const isNode = typeof window === 'undefined';
let math;
if (isNode) {
    math = require('mathjs');
} else {
    math = window.math;
}

class MoMSolver {
    constructor(frequencyMhz) {
        this.c = 2.99792458e8;
        this.f = frequencyMhz * 1e6;
        this.lambda_ = this.c / this.f;
        this.k = 2 * Math.PI / this.lambda_;
        this.mu0 = 4 * Math.PI * 1e-7;
        this.omega = 2 * Math.PI * this.f;
        this.Z0 = 376.73;
        this.segments = [];
        this.currents = [];
        this.inputImpedance = math.complex(0, 0);
        this.feedCurrent = math.complex(0, 0);
    }

    add_wire(start, end, radius, num_segments = 20) {
        start = math.matrix(start);
        end = math.matrix(end);
        const vec = math.subtract(end, start);
        const length = math.norm(vec);
        if (length === 0) return 0;
        const dl = length / num_segments;
        const unit_vec = math.divide(vec, length);

        for (let i = 0; i < num_segments; i++) {
            const p1 = math.add(start, math.multiply(unit_vec, i * dl));
            const p2 = math.add(start, math.multiply(unit_vec, (i + 1) * dl));
            const center = math.divide(math.add(p1, p2), 2);
            this.segments.push({
                p1: p1, p2: p2, center: center,
                length: dl, radius: radius, orientation: unit_vec
            });
        }
        return num_segments;
    }

    solve(feed_indices) {
        const N = this.segments.length;
        if (N === 0) return;

        let Z = math.zeros(N, N);
        let V = math.zeros(N, 1);

        const indices_to_feed = feed_indices || [Math.floor(N / 2)];
        indices_to_feed.forEach(idx => {
            if (idx < N) V.set([idx, 0], math.complex(-1.0, 0));
        });

        for (let m = 0; m < N; m++) {
            for (let n = 0; n < N; n++) {
                const rm = this.segments[m].center;
                const rn = this.segments[n].center;
                const dist = math.norm(math.subtract(rm, rn));

                if (m === n) {
                    const delta = this.segments[m].length;
                    const a = this.segments[m].radius;
                    const shapeFactor = 2 * Math.log(delta / (2 * a));
                    const Z_nn = math.multiply(math.complex(0, -1 * (this.Z0 * this.k * delta) / (2 * Math.PI)), shapeFactor);
                    Z.set([m, n], Z_nn);
                } else {
                    const phase = math.exp(math.complex(0, -this.k * dist));
                    const greens = dist > 0 ? math.divide(phase, (4 * Math.PI * dist)) : 0;
                    let Z_vector = math.multiply(math.complex(0, this.omega * this.mu0 * this.segments[m].length * this.segments[n].length), greens);
                    const orientation_dot = math.dot(this.segments[m].orientation.toArray(), this.segments[n].orientation.toArray());
                    Z_vector = math.multiply(Z_vector, orientation_dot);
                    Z.set([m, n], Z_vector);
                }
            }
        }

        try {
            this.currents = math.flatten(math.lusolve(Z, V)).toArray();
            const feed_idx = indices_to_feed[0];
            this.feedCurrent = this.currents[feed_idx];
            this.inputImpedance = math.divide(math.complex(-1.0, 0), this.feedCurrent);
        } catch (e) {
            console.error(e);
            this.currents = Array(N).fill(math.complex(0, 0));
        }
    }

    _linspace(start, stop, num) {
        const step = (stop - start) / (num - 1);
        return Array.from({length: num}, (_, i) => start + step * i);
    }

    compute_performance() {
        if (this.segments.length === 0) return { gainPattern: [], maxGain: 0, inputImpedance: 0 };

        const theta_steps = 30;
        const phi_steps = 60;
        const thetas = this._linspace(0.001, Math.PI - 0.001, theta_steps);
        const phis = this._linspace(0, 2 * Math.PI, phi_steps);

        let U_pattern = [];
        let max_U = 0;
        let totalPower = 0;
        const d_theta = Math.PI / (theta_steps - 1);
        const d_phi = (2 * Math.PI) / (phi_steps - 1);

        for (const theta of thetas) {
            let row = [];
            for (const phi of phis) {
                const r_hat = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
                let E_sum = math.complex(0, 0);

                for (let i = 0; i < this.segments.length; i++) {
                    const I_i = this.currents[i];
                    const pos = this.segments[i].center.toArray();
                    const phase_val = this.k * math.dot(r_hat, pos);
                    const phase_term = math.exp(math.complex(0, phase_val));
                    const theta_hat = [
                        Math.cos(theta) * Math.cos(phi),
                        Math.cos(theta) * Math.sin(phi),
                        -Math.sin(theta)
                    ];
                    const align = math.dot(this.segments[i].orientation.toArray(), theta_hat);
                    const contribution = math.multiply(math.multiply(I_i, phase_term), align);
                    E_sum = math.add(E_sum, contribution);
                }

                const U = math.abs(E_sum) ** 2;
                if (U > max_U) max_U = U;
                row.push(U);
                totalPower += U * Math.sin(theta) * d_theta * d_phi;
            }
            U_pattern.push(row);
        }

        const gainPattern = (max_U > 0) ? U_pattern.map(r => r.map(v => v / max_U)) : U_pattern;
        const directivity = (totalPower > 0) ? (4 * Math.PI * max_U) / totalPower : 0;
        return { gainPattern, maxGain: directivity, inputImpedance: this.inputImpedance };
    }
}

if (isNode) {
    module.exports = { MoMSolver };
}
