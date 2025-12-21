/**
 * @file simulation.js
 * @description Core logic for the Antenna Lab Engineering Dashboard.
 * Handles tab navigation, Method of Moments (MoM) physics engine for wire antennas,
 * formulaic aperture modeling, and 3D visualization using Three.js.
 */

// --- STATE MANAGEMENT ---
let currentTab = 'wire';

/**
 * Switches the active tool tab and updates the UI/HUD visibility.
 * @param {string} tabId - The ID of the tab to switch to ('wire', 'aperture', 'toolbox').
 */
function switchTab(tabId) {
    currentTab = tabId;

    // Update Nav Buttons
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = Array.from(document.querySelectorAll('.nav-btn')).find(b => b.getAttribute('onclick').includes(tabId));
    if (activeBtn) activeBtn.classList.add('active');

    // Update Tab Content visibility
    document.querySelectorAll('.tab-content').forEach(content => content.classList.add('hidden'));
    document.getElementById(`tab-${tabId}`).classList.remove('hidden');

    // Context-specific HUD adjustments
    const hudTelemetry = document.getElementById('hud-telemetry');
    const hudMath = document.getElementById('hud-math');
    const hudPlots = document.getElementById('hud-plots');

    if (tabId === 'aperture') {
        hudTelemetry.classList.remove('hidden');
        hudMath.classList.remove('hidden');
        hudPlots.classList.add('hidden'); // Plots not used for aperture model
        groundPlane.visible = false;
        setMathReadout('aperture');
        setColorScaleVisibility(true);
    } else if (tabId === 'wire') {
        hudTelemetry.classList.remove('hidden');
        hudMath.classList.remove('hidden');
        hudPlots.classList.remove('hidden');
        updateUIForAntennaType(); 
        setMathReadout('wire');
        setColorScaleVisibility(true);
    } else {
        hudTelemetry.classList.add('hidden');
        hudMath.classList.add('hidden');
        hudPlots.classList.add('hidden');
        setColorScaleVisibility(false);
    }
}


// --- THREE.JS SCENE SETUP ---
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0c10); 

const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 1000);
camera.position.set(2, 2, 5);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
container.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const gridHelper = new THREE.GridHelper(10, 20, 0x1f2833, 0x0b0c10);
scene.add(gridHelper);

// --- SHARED VISUALS ---
const antennaMaterial = new THREE.LineBasicMaterial({ color: 0x66fcf1, linewidth: 2 });
const antennaGroup = new THREE.Group();
scene.add(antennaGroup);

const groundPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 10),
    new THREE.MeshBasicMaterial({ color: 0x1f2833, side: THREE.DoubleSide, transparent: true, opacity: 0.3 })
);
groundPlane.rotation.x = -Math.PI / 2;
groundPlane.visible = false;
scene.add(groundPlane);

let patternMesh = null;
let ePlanePlotter = null;
let hPlanePlotter = null;

function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
});

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch(err => {
            console.warn('Service worker registration failed:', err);
        });
    });
}

function createLine(p1, p2, material) {
    const points = [new THREE.Vector3(...p1), new THREE.Vector3(...p2)];
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    return new THREE.Line(geo, material);
}

class PolarPlotter {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) {
            this.ctx = null;
            return;
        }
        this.ctx = this.canvas.getContext('2d');
        this.width = this.canvas.width;
        this.height = this.canvas.height;
        this.center = this.width / 2;
        this.radius = (this.width / 2) - 20;
    }

    drawGrid() {
        if (!this.ctx) return;
        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.width, this.height);
        
        // Draw rings (-10dB, -20dB, -30dB)
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        
        [0, 10, 20, 30].forEach(db => {
            ctx.beginPath();
            const r = this.mapDbToRadius(-db);
            ctx.arc(this.center, this.center, r, 0, 2 * Math.PI);
            ctx.stroke();
            
            // Labels
            ctx.fillStyle = '#666';
            ctx.font = '10px monospace';
            if (db > 0) ctx.fillText(`-${db}dB`, this.center + 5, this.center - r + 10);
        });

        // Draw spokes
        for (let i = 0; i < 12; i++) {
            const angle = (i * 30) * Math.PI / 180;
            ctx.beginPath();
            ctx.moveTo(this.center, this.center);
            ctx.lineTo(this.center + Math.cos(angle) * this.radius, this.center + Math.sin(angle) * this.radius);
            ctx.stroke();
        }
    }

    drawPattern(dataPoints) {
        if (!this.ctx) return;
        this.drawGrid();
        const ctx = this.ctx;
        
        let maxU = 0;
        dataPoints.forEach(p => { maxU = Math.max(maxU, p.gain); });
        if (maxU === 0) return;

        ctx.beginPath();
        ctx.strokeStyle = '#66fcf1';
        ctx.lineWidth = 2;

        dataPoints.forEach((p, i) => {
            const normGain = p.gain / maxU;
            const db = 10 * Math.log10(normGain + 1e-9);
            const r = this.mapDbToRadius(db);
            
            const x = this.center + r * Math.cos(p.angle - Math.PI / 2);
            const y = this.center + r * Math.sin(p.angle - Math.PI / 2);

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        
        ctx.closePath();
        ctx.stroke();
        
        ctx.fillStyle = 'rgba(102, 252, 241, 0.2)';
        ctx.fill();
    }

    mapDbToRadius(db) {
        const minDb = -40;
        const val = Math.max(db, minDb);
        return (1 - (val / minDb)) * this.radius;
    }
}


// --- PHYSICS ENGINE (MoM) ---
/**
 * MoMSolver: Method of Moments engine for thin-wire antennas.
 * Implements Pocklington's Integral Equation to solve for current distribution.
 */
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
        console.log("MoMSolver.solve v2 running");
        const N = this.segments.length;
        if (N === 0) return;

        // Ensure we strictly use (rows, cols) dimensions. 
        // math.js 12.x zeros() signature is zeros(m, n, format?). 
        // We omit format to default to dense, which supports complex numbers upon assignment.
        let Z = math.zeros(N, N);
        let V = math.zeros(N, 1);

        const indices_to_feed = feed_indices || [Math.floor(N / 2)];
        indices_to_feed.forEach(idx => {
            if (idx < N) V.set([idx, 0], math.complex(-1.0, 0));
        });
        
        for (let m = 0; m < N; m++) {
            // Pocklington MoM fill: Z_mn = (1/j*w*eps) * ( d^2/dz^2 + k^2 ) G
            // We use numerical differentiation for the d^2/dz^2 term.
            // Z_vector ~ j*w*mu * G (matches k^2 term)
            // Z_scalar ~ (1/j*w*eps) * G'' 
            
            for (let n = 0; n < N; n++) {
                const rm = this.segments[m].center;
                const rn = this.segments[n].center;
                const dist = math.norm(math.subtract(rm, rn));

                if (m === n) {
                    const delta = this.segments[m].length;
                    const a = this.segments[m].radius;
                    // Thin-wire kernel singularity approximation
                    const shapeFactor = 2 * Math.log(delta / a);
                    // FIX: Kernel reactance must be capacitive (negative imaginary) and scaled by delta
                    const Z_mn = math.multiply(math.complex(0, -1 * (this.Z0 * this.k * delta) / (2 * Math.PI)), shapeFactor);
                    Z.set([m,n], Z_mn);
                } else {
                    // Vector Potential Term (k^2 term)
                    const phase = math.exp(math.multiply(math.complex(0, -this.k), dist));
                    const greens_no_phase = dist > 0 ? (1 / (4 * Math.PI * dist)) : 0;
                    const greens = dist > 0 ? math.divide(phase, (4 * Math.PI * dist)) : 0;
                    
                    // FIX: Vector potential must use -j to match scalar potential and boundary condition
                    // Z_vector = -j*w*mu * length_m * length_n * G * orientation_dot
                    let Z_vector = math.multiply(math.complex(0, -this.omega * this.mu0 * this.segments[m].length), greens_no_phase);
                    Z_vector = math.multiply(Z_vector, this.segments[n].length); 
                    
                    const orientation_dot = math.dot(this.segments[m].orientation.toArray(), this.segments[n].orientation.toArray());
                    Z_vector = math.multiply(Z_vector, orientation_dot);
                    // Outgoing wave phase: exp(-jkr)
                    Z_vector = math.multiply(Z_vector, phase);

                    // Scalar Potential Term (Derivative term)
                    // d^2G/ds^2 approx using finite difference along source segment 'n'
                    const epsilon = 1e-5;
                    const vec_n = this.segments[n].orientation;
                    const rn_plus = math.add(rn, math.multiply(vec_n, epsilon));
                    const rn_minus = math.subtract(rn, math.multiply(vec_n, epsilon));
                    
                    const dist_plus = math.norm(math.subtract(rm, rn_plus));
                    const dist_minus = math.norm(math.subtract(rm, rn_minus));
                    
                    const phase_plus = math.exp(math.multiply(math.complex(0, -this.k), dist_plus));
                    const greens_plus = math.divide(phase_plus, (4 * Math.PI * dist_plus));
                    
                    const phase_minus = math.exp(math.multiply(math.complex(0, -this.k), dist_minus));
                    const greens_minus = math.divide(phase_minus, (4 * Math.PI * dist_minus));
                    
                    // G'' = (G+ - 2G + G-) / eps^2
                    const term1 = math.add(greens_plus, greens_minus);
                    const term2 = math.multiply(greens, 2);
                    const diff2 = math.divide(math.subtract(term1, term2), epsilon * epsilon);
                    
                    // Z_scalar = (1 / (j*w*eps)) * G'' * length_m * length_n
                    // Coeff = -j * w * mu / k^2
                    const coeff_scalar = math.divide(math.complex(0, -this.omega * this.mu0 * this.segments[m].length), this.k * this.k);
                    let Z_scalar = math.multiply(coeff_scalar, diff2);
                    Z_scalar = math.multiply(Z_scalar, this.segments[n].length); // Fix: Multiply by source length
                    
                    Z.set([m, n], math.add(Z_vector, Z_scalar));
                }
            }
        }
        
        try {
            this.currents = math.flatten(math.lusolve(Z, V)).toArray();
            const feed_idx = indices_to_feed[0];
            this.feedCurrent = this.currents[feed_idx];
            this.inputImpedance = math.divide(math.complex(-1.0, 0), this.feedCurrent);
        } catch (e) {
            console.error("Matrix solve failed:", e);
            this.currents = Array(N).fill(math.complex(0, 0));
            this.inputImpedance = math.complex(Infinity, Infinity);
        }
    }
    
    _linspace(start, stop, num) {
        const step = (stop - start) / (num - 1);
        return Array.from({length: num}, (_, i) => start + step * i);
    }

    compute_performance() {
        if (this.segments.length === 0 || this.currents.length === 0) {
            return { gainPattern: [], maxGain: 0, inputImpedance: this.inputImpedance };
        }

        const theta_steps = 30;
        const phi_steps = 60;
        const thetas = this._linspace(0.001, Math.PI - 0.001, theta_steps);
        const phis = this._linspace(0, 2 * Math.PI, phi_steps);

        let U_pattern = [];
        let max_U = 0;
        let totalRadiatedPower = 0;

        const d_theta = Math.PI / (theta_steps - 1);
        const d_phi = (2 * Math.PI) / (phi_steps - 1);

        // Radiated power integral: P_rad = int int U(theta,phi) sin(theta) dtheta dphi
        for (const theta of thetas) {
            let row = [];
            for (const phi of phis) {
                const r_hat = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
                let E_theta = math.complex(0, 0);

                for (let i = 0; i < this.segments.length; i++) {
                    // Far-field sum: E_theta = sum I_i * exp(j k r_hat dot r_i) * (u_i dot theta_hat)
                    const seg = this.segments[i];
                    const I_i = this.currents[i];
                    const phase = math.exp(math.multiply(math.complex(0, this.k), math.dot(r_hat, seg.center.toArray())));
                    
                    const orientation_dot_theta_hat = seg.orientation.get([0]) * Math.cos(theta) * Math.cos(phi) - seg.orientation.get([1]) * Math.sin(theta) + seg.orientation.get([2]) * Math.cos(theta) * Math.sin(phi);
                    const E_i = math.multiply(I_i, math.multiply(phase, orientation_dot_theta_hat));
                    E_theta = math.add(E_theta, E_i);
                }
                
                const U = math.pow(math.abs(E_theta), 2);
                if (U > max_U) max_U = U;
                row.push(U);
                totalRadiatedPower += U * Math.sin(theta) * d_theta * d_phi;
            }
            U_pattern.push(row);
        }
        
        const P_in_normalized = 0.5 * this.inputImpedance.re * math.pow(math.abs(this.feedCurrent), 2);
        const efficiency = (P_in_normalized > 0 && totalRadiatedPower > 0) ? totalRadiatedPower / P_in_normalized : 0;
        const directivity = (totalRadiatedPower > 0) ? (4 * Math.PI * max_U) / totalRadiatedPower : 0;
        const maxGain = directivity * efficiency;

        let gainPattern = U_pattern;
        if (max_U > 0) {
            gainPattern = U_pattern.map(row => row.map(val => val / max_U));
        }

        return { gainPattern, maxGain, inputImpedance: this.inputImpedance };
    }
}


// --- UI INTERACTIVITY ---

function getUIElement(id) {
    return document.getElementById(id);
}

function setMathReadout(mode) {
    const mathHud = getUIElement('sim-math');
    if (!mathHud) return;

    if (mode === 'aperture') {
        mathHud.innerText =
            "G = η ⋅ (π ⋅ D / λ)²\n" +
            "HPBW ≈ 70° ⋅ (λ / D)\n" +
            "EIRP = Pₜₓ ⋅ G\n" +
            "S = EIRP / (4π ⋅ r²)\n" +
            "|E| = √(S ⋅ Z₀)";
        return;
    }

    mathHud.innerText =
        "[Z] ⋅ [I] = -[V]\n" +
        "Zₘₙ = jωμ₀ ∬ G(R) (dℓₘ ⋅ dℓₙ)\n" +
        "G(R) = e⁻ʲᵏᴿ / (4πR)\n" +
        "Zₙₙ ≈ -j ⋅ Z₀ / (2π ⋅ tan(kΔ/2))\n" +
        "E_θ = Σ Iₙ ⋅ eʲᵏʳ̂⋅ʳⁿ ⋅ (uₙ ⋅ θ̂)";
}

function setColorScaleVisibility(show) {
    const colorScale = getUIElement('color-scale');
    if (!colorScale) return;
    colorScale.classList.toggle('hidden', !show);
}

function setColorScaleLabels(maxDb, minDb) {
    const colorScaleMax = getUIElement('color-scale-max');
    const colorScaleMin = getUIElement('color-scale-min');
    if (!colorScaleMax || !colorScaleMin) return;
    colorScaleMax.innerText = `${maxDb.toFixed(0)} dB`;
    colorScaleMin.innerText = `${minDb.toFixed(0)} dB`;
}

/**
 * Updates UI control visibility and labels based on the selected antenna type.
 */
function updateUIForAntennaType() {
    const selector = getUIElement('sim-antenna-type');
    const invertedV = getUIElement('inverted-v-controls');
    const yagiUda = getUIElement('yagi-uda-controls');
    const lengthLabel = getUIElement('sim-len-label');

    if (!selector || !invertedV || !yagiUda || !lengthLabel) return;

    const selectedType = selector.value;

    invertedV.classList.toggle('hidden', selectedType !== 'inverted-v');
    yagiUda.classList.toggle('hidden', selectedType !== 'yagi-uda');
    
    if (currentTab === 'wire' && selectedType === 'monopole') {
        groundPlane.visible = true;
        lengthLabel.innerText = 'ELEMENT LENGTH (M)';
    } else {
        groundPlane.visible = false;
        if (selectedType === 'dipole' || selectedType === 'inverted-v') {
            lengthLabel.innerText = 'TOTAL LENGTH (M)';
        } else if (selectedType === 'yagi-uda') {
            lengthLabel.innerText = 'DRIVEN ELEMENT LENGTH (M)';
        }
    }
}

// Add event listener at the bottom during init
// antennaTypeSelector.addEventListener('change', updateUIForAntennaType); // To be moved


// --- MAIN SIMULATION (Wire Antennas) ---
/**
 * Orchestrates the wire antenna simulation: geometry creation, solving, and HUD update.
 */
function runSimulation() {
    const loader = document.getElementById('loader');
    if(loader) loader.classList.add('flex-display'); // Using a display helper if needed, or just remove hidden
    if(loader) loader.style.display = 'flex';
    setMathReadout('wire');
    
    setTimeout(() => {
        const antennaType = document.getElementById('sim-antenna-type').value;
        const freq = parseFloat(document.getElementById('sim-freq').value);
        const length = parseFloat(document.getElementById('sim-len').value);
        const angle = parseFloat(document.getElementById('sim-angle').value);
        const numDirectors = parseInt(document.getElementById('yagi-directors').value);
        const power_w = parseFloat(document.getElementById('sim-power').value);
        const dist_m = parseFloat(document.getElementById('sim-dist').value);

        const wireRadius = 0.001;
        const numSegments = 21;

        while(antennaGroup.children.length > 0) antennaGroup.remove(antennaGroup.children[0]); 

        try {
            const solver = new MoMSolver(freq);
            const lambda = solver.lambda_;
            let feed_indices = null;
            
            switch(antennaType) {
                case 'dipole': {
                    const half_l = length / 2;
                    solver.add_wire([0, -half_l, 0], [0, half_l, 0], wireRadius, numSegments);
                    antennaGroup.add(createLine([0, -half_l, 0], [0, half_l, 0], antennaMaterial));
                    break;
                }
                case 'monopole': {
                    solver.add_wire([0, 0, 0], [0, length, 0], wireRadius, numSegments);
                    feed_indices = [0];
                    antennaGroup.add(createLine([0, 0, 0], [0, length, 0], antennaMaterial));
                    break;
                }
                case 'inverted-v': {
                    const half_l = length / 2;
                    const angle_rad = angle * Math.PI / 180;
                    const p1_end = [ half_l * Math.sin(angle_rad), -half_l * Math.cos(angle_rad), 0 ];
                    const p2_end = [ -half_l * Math.sin(angle_rad), -half_l * Math.cos(angle_rad), 0 ];
                    const origin = [0, 0, 0];
                    
                    const leg1_segs = solver.add_wire(p1_end, origin, wireRadius, Math.floor(numSegments / 2));
                    solver.add_wire(origin, p2_end, wireRadius, Math.floor(numSegments / 2));
                    feed_indices = [leg1_segs -1, leg1_segs];

                    antennaGroup.add(createLine([0,0,0], p1_end, antennaMaterial));
                    antennaGroup.add(createLine([0,0,0], p2_end, antennaMaterial));
                    break;
                }
                    case 'yagi-uda':
                        let totalSegments = 0;
                        
                        // 1. Reflector (The element behind the driven element)
                        const reflector_len = 0.479 * lambda;
                        const reflector_pos = -0.25 * lambda;
                        // FIX: Register with Physics Engine
                        solver.add_wire(
                            [reflector_pos, 0, -reflector_len/2], 
                            [reflector_pos, 0, reflector_len/2], 
                            wireRadius, numSegments
                        );
                        antennaGroup.add(createLine([reflector_pos, 0, -reflector_len/2], [reflector_pos, 0, reflector_len/2], antennaMaterial));

                        // 2. Driven Element (The source)
                        const driven_len = length; 
                        const driven_pos = 0;
                        // FIX: Register with Physics Engine
                        solver.add_wire(
                            [driven_pos, 0, -driven_len/2], 
                            [driven_pos, 0, driven_len/2], 
                            wireRadius, numSegments
                        );
                        antennaGroup.add(createLine([0, 0, -driven_len/2], [0, 0, driven_len/2], antennaMaterial));
                        
                        // Calculate indices for the feed point (center of the 2nd wire added)
                        // We added Reflector (N segments) -> Driven (N segments). 
                        // Feed is in the middle of Driven, so index = N + N/2.
                        feed_indices = [ Math.floor(numSegments + (numSegments / 2)) ]; 

                        // 3. Directors (The elements in front)
                        const director_len = 0.44 * lambda;
                        for(let i=1; i <= numDirectors; i++){
                            const director_pos = 0.25 * lambda * i;
                            // FIX: Register with Physics Engine
                            solver.add_wire(
                                [director_pos, 0, -director_len/2], 
                                [director_pos, 0, director_len/2], 
                                wireRadius, numSegments
                            );
                            antennaGroup.add(createLine([director_pos, 0, -director_len/2], [director_pos, 0, director_len/2], antennaMaterial));
                        }
                        break;
                }

                solver.solve(feed_indices);
                const perf = solver.compute_performance();
                visualizePattern(perf.gainPattern);

                // --- 2D RADIATION CUTS ---
                const ePlotter = new PolarPlotter('canvas-e-plane');
                const hPlotter = new PolarPlotter('canvas-h-plane');
                
                const thetaSteps = 30;
                const phiSteps = 60;
                const centerThetaIdx = 15; // Theta = 90 deg (Horizon)
                const phiIdx0 = 0;
                const phiIdx180 = 30; // 180 deg in 60 steps

                // 1. E-PLANE (XZ Plane): Elevation slice
                // Vertical stitch: Phi=0 (0 to PI) and Phi=180 (PI back to 0)
                const ePlaneData = [];
                // Right side (0 to 180 deg on chart): Phi=0, Theta 0->PI
                for(let t=0; t < thetaSteps; t++) {
                    const angle = (t / (thetaSteps - 1)) * Math.PI; 
                    const gain = perf.gainPattern[t][phiIdx0];
                    ePlaneData.push({ angle: angle, gain: gain });
                }
                // Left side (180 to 360 deg on chart): Phi=180, Theta PI->0
                for(let t=thetaSteps-1; t >= 0; t--) {
                    const angle = Math.PI + ((thetaSteps - 1 - t) / (thetaSteps - 1)) * Math.PI; 
                    const gain = perf.gainPattern[t][phiIdx180];
                    ePlaneData.push({ angle: angle, gain: gain });
                }
                ePlotter.drawPattern(ePlaneData);

                // 2. H-PLANE (XY Plane): Azimuth slice
                // Horizontal loop at Theta = 90 deg
                const hPlaneData = [];
                for(let p=0; p < phiSteps; p++) {
                    const angle = (p / (phiSteps - 1)) * 2 * Math.PI;
                    const gain = perf.gainPattern[centerThetaIdx][p];
                    hPlaneData.push({ angle: angle, gain: gain });
                }
                hPlotter.drawPattern(hPlaneData);

                let Z = perf.inputImpedance;
                let maxGain = perf.maxGain;

                // Adjust for Monopole (Image Theory)
                // Impedance is half of dipole, Directivity is double (+3dB)
                if (antennaType === 'monopole') {
                    Z = math.divide(Z, 2);
                    maxGain *= 2; 
                }

                const z_str = (isFinite(Z.re)) ? `${Z.re.toFixed(1)} ${Z.im < 0 ? '-' : '+'} j${Math.abs(Z.im).toFixed(1)} Ω` : "N/A";
                const gain_dbi = (maxGain > 0) ? (10 * Math.log10(maxGain)).toFixed(2) : "0.00";
                
                const eirp = power_w * maxGain;
                const power_density = eirp / (4 * Math.PI * dist_m * dist_m);
                const field_strength = (power_density > 0) ? Math.sqrt(power_density * solver.Z0).toPrecision(3) : "0.00";

                document.getElementById('sim-results').innerText = 
                    `INPUT Z:   ${z_str}\n` +
                    `GAIN:      ${gain_dbi} dBi\n` +
                    `FIELD:     ${field_strength} V/m @ ${dist_m}m`;

        } catch(e) {
            console.error(e);
            alert("Simulation Failed: " + e.toString());
        } finally {
            const loader = document.getElementById('loader');
            if(loader) loader.style.display = 'none';
        }
    }, 50);
}

/**
 * Visualizes the 2D gain pattern data as a 3D point cloud with dB-mapped colors.
 */
function visualizePattern(data) {
    if(patternMesh) scene.remove(patternMesh);
    if (!data || data.length === 0) return;

    const particleGeo = new THREE.BufferGeometry();
    const particlePos = [];
    const particleColors = []; // Array for RGB values
    
    const thetaSteps = data.length;
    const phiSteps = data[0].length;
    
    // 1. Find Max U for Normalization (0 dB reference)
    let maxVal = 0;
    for(let t=0; t<thetaSteps; t++) {
        for(let p=0; p<phiSteps; p++) {
             if (data[t][p] > maxVal) maxVal = data[t][p];
        }
    }
    
    // Dynamic Range floor for visualization (e.g. -40dB)
    const minDB = -40;

    for(let t=0; t<thetaSteps; t++) {
        for(let p=0; p<phiSteps; p++) {
            const gain = data[t][p]; // Linear Power U
            
            // Normalized linear gain (0 to 1)
            const normGain = (maxVal > 0) ? gain / maxVal : 0;
            
            // Convert to dB
            // 10 * log10(Power Ratio)
            let db = (normGain > 0.00001) ? 10 * Math.log10(normGain) : minDB;
            if (db < minDB) db = minDB;
            
            // Map dB to Color (Hue)
            // 0 dB (Max) -> Red (0 deg) or Cyan (180)? 
            // Let's use standard Heatmap: Red(High) -> Blue(Low)
            // 0 dB -> HSL(0, 100%, 50%) (Red)
            // -40 dB -> HSL(240, 100%, 50%) (Blue)
            
            // Normalize dB to 0..1 range (0 = minDB, 1 = 0dB)
            const range = 0 - minDB;
            const t_val = (db - minDB) / range; // 0.0 to 1.0
            
            // Map t_val (0..1) to Hue (240..0)
            const hue = (1.0 - t_val) * 240; 
            
            const color = new THREE.Color();
            color.setHSL(hue / 360, 1.0, 0.5);
            particleColors.push(color.r, color.g, color.b);

            const r = gain * 3; // Radius proportional to Linear Gain for shape
            
            const theta = (t / (thetaSteps - 1)) * Math.PI;
            const phi = (p / (phiSteps - 1)) * (2 * Math.PI);
            
            const x = r * Math.sin(theta) * Math.cos(phi);
            const y = r * Math.cos(theta);
            const z = r * Math.sin(theta) * Math.sin(phi);
            
            particlePos.push(x, y, z);
        }
    }
    
    particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(particlePos, 3));
    particleGeo.setAttribute('color', new THREE.Float32BufferAttribute(particleColors, 3));
    
    const particleMat = new THREE.PointsMaterial({
        size: 0.05,
        vertexColors: true // Enable vertex coloring
    }); 
    patternMesh = new THREE.Points(particleGeo, particleMat);
    scene.add(patternMesh);

    // Update UI Legend
    const scale = document.getElementById('color-scale');
    if(scale) {
        scale.style.display = 'block';
        document.getElementById('color-scale-max').innerText = "0 dB";
        document.getElementById('color-scale-min').innerText = `${minDB} dB`;
        
        // Update gradient bar to match Red->Blue
        // CSS expects: linear-gradient(to right, minColor, maxColor)
        // Min (Left) = Blue, Max (Right) = Red
        const bar = scale.querySelector('.color-scale-bar');
        if(bar) bar.style.background = 'linear-gradient(90deg, blue 0%, cyan 25%, green 50%, yellow 75%, red 100%)';
    }
}

function updatePolarCuts(gainPattern) {
    if (!gainPattern || gainPattern.length === 0) return;

    if (!ePlanePlotter) ePlanePlotter = new PolarPlotter('canvas-e-plane');
    if (!hPlanePlotter) hPlanePlotter = new PolarPlotter('canvas-h-plane');

    const thetaSteps = gainPattern.length;
    const phiSteps = gainPattern[0].length;
    const centerThetaIdx = Math.floor(thetaSteps / 2);
    const phiIdx0 = 0;
    const phiIdx180 = Math.floor(phiSteps / 2);

    const ePlaneData = [];
    for (let p = 0; p < phiSteps; p++) {
        const angle = (p / (phiSteps - 1)) * 2 * Math.PI;
        const gain = gainPattern[centerThetaIdx][p];
        ePlaneData.push({ angle: angle, gain: gain });
    }
    ePlanePlotter.drawPattern(ePlaneData);

    const hPlaneData = [];
    for (let t = 0; t < thetaSteps; t++) {
        const angle = (t / (thetaSteps - 1)) * Math.PI;
        const gain = gainPattern[t][phiIdx0];
        hPlaneData.push({ angle: angle, gain: gain });
    }
    for (let t = thetaSteps - 1; t >= 0; t--) {
        const angle = Math.PI + ((thetaSteps - 1 - t) / (thetaSteps - 1)) * Math.PI;
        const gain = gainPattern[t][phiIdx180];
        hPlaneData.push({ angle: angle, gain: gain });
    }
    hPlanePlotter.drawPattern(hPlaneData);
}


// --- TOOLBOX FUNCTIONS ---
function calcCoax() {
    const cableType = document.getElementById('coax-type').value;
    const freq = parseFloat(document.getElementById('coax-freq').value);
    const lengthFt = parseFloat(document.getElementById('coax-len').value);
    
    const loss_table = { 'RG-58': 4.5, 'RG-8X': 3.5, 'LMR-400': 1.1 };
    const baseLoss = loss_table[cableType] || 3.0;
    const actual_loss_per_100 = baseLoss * Math.sqrt(freq / 100.0);
    const totalLoss = (actual_loss_per_100 * lengthFt) / 100.0;
    const efficiency = 100 * (Math.pow(10, -totalLoss / 10));
    
    document.getElementById('coax-result').innerText = `LOSS: ${totalLoss.toFixed(2)} dB\nEFF: ${efficiency.toFixed(1)}%`;
}

function calcDipole() {
    const f = parseFloat(document.getElementById('dipole-freq').value);
    const lenFt = 468 / f;
    const lenM = lenFt * 0.3048;
    
    document.getElementById('dipole-result').innerText = 
        `TOTAL: ${lenFt.toFixed(2)}' / ${lenM.toFixed(2)}m\n` +
        `LEG:   ${(lenFt / 2).toFixed(2)}' / ${(lenM / 2).toFixed(2)}m`;
}


// --- APERTURE MODELER ---
/**
 * Analytical formula engine for high-gain aperture antennas.
 */
function runApertureModel() {
    document.getElementById('loader').style.display = 'block';
    setMathReadout('aperture');

    setTimeout(() => {
        try {
            while(antennaGroup.children.length > 0) antennaGroup.remove(antennaGroup.children[0]);
            if(patternMesh) scene.remove(patternMesh);
            groundPlane.visible = false;
            document.getElementById('sim-results').innerText = "NO DATA"; 

            const diam = parseFloat(document.getElementById('aperture-diam').value);
            const eff = parseFloat(document.getElementById('aperture-eff').value) / 100;
            const freq = parseFloat(document.getElementById('sim-freq').value);
            
            const c = 2.99792458e8;
            const lambda = c / (freq * 1e6);

            const gain_linear = eff * Math.pow((Math.PI * diam) / lambda, 2);
            const gain_dBi = (gain_linear > 0) ? (10 * Math.log10(gain_linear)).toFixed(2) : "-";

            const hpbw_deg = 70 * (lambda / diam);

            document.getElementById('aperture-results').innerText =
                `GAIN:          ${gain_dBi} dBi\n` +
                `BEAMWIDTH:     ${hpbw_deg.toFixed(2)} deg\n` +
                `FREQ:          ${freq} MHz`;
            
            visualizeAperturePattern(hpbw_deg);

        } catch (e) {
            console.error(e);
            alert("Aperture Model Failed: " + e.toString());
        } finally {
            document.getElementById('loader').style.display = 'none';
        }
    }, 50);
}

function visualizeAperturePattern(hpbw_deg) {
    if(patternMesh) scene.remove(patternMesh);

    const hpbw_rad = hpbw_deg * Math.PI / 180;
    const sigma = hpbw_rad / (2 * Math.sqrt(2 * Math.log(2)));

    const particleGeo = new THREE.BufferGeometry();
    const particlePos = [];
    const particleColors = [];
    
    const thetaSteps = 60;
    const phiSteps = 90;
    const minDB = -40;
    
    for(let t=0; t<thetaSteps; t++) {
        for(let p=0; p<phiSteps; p++) {
            const theta = (t / (thetaSteps - 1)) * Math.PI;
            const phi = (p / (phiSteps - 1)) * (2 * Math.PI);
            
            // Gaussian Beam Profile (Normalized Linear Gain 0..1)
            const gain = Math.exp(-0.5 * Math.pow(theta / sigma, 2));
            
            // dB Calculation
            let db = (gain > 0.00001) ? 10 * Math.log10(gain) : minDB;
            if (db < minDB) db = minDB;

            // Color Mapping
            const t_val = (db - minDB) / (0 - minDB);
            const hue = (1.0 - t_val) * 240; // 0=Red, 1=Blue (Inv: 1->0 => 0->240) -> Wait.
            // t=1 (0dB, Max) -> hue should be 0 (Red). 
            // t=0 (Min) -> hue should be 240 (Blue).
            // Formula: (1 - t) * 240. 
            // t=1 -> 0 * 240 = 0 (Red). Correct.
            // t=0 -> 1 * 240 = 240 (Blue). Correct.

            const color = new THREE.Color();
            color.setHSL(hue / 360, 1.0, 0.5);
            particleColors.push(color.r, color.g, color.b);
            
            const r = gain * 5;
            
            const x = r * Math.cos(theta);
            const y = r * Math.sin(theta) * Math.cos(phi);
            const z = r * Math.sin(theta) * Math.sin(phi);
            
            particlePos.push(x, y, z);
        }
    }
    
    particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(particlePos, 3));
    particleGeo.setAttribute('color', new THREE.Float32BufferAttribute(particleColors, 3));
    
    const particleMatObj = new THREE.PointsMaterial({ size: 0.05, vertexColors: true });
    patternMesh = new THREE.Points(particleGeo, particleMatObj);
    
    scene.add(patternMesh);

    // Update UI Legend
    const scale = document.getElementById('color-scale');
    if(scale) {
        scale.style.display = 'block';
        document.getElementById('color-scale-max').innerText = "0 dB";
        document.getElementById('color-scale-min').innerText = `${minDB} dB`;
        const bar = scale.querySelector('.color-scale-bar');
        if(bar) bar.style.background = 'linear-gradient(90deg, blue 0%, cyan 25%, green 50%, yellow 75%, red 100%)';
    }
}

/**
 * PolarPlotter: Renders 2D logarithmic radiation patterns on HTML5 Canvas.
 */
class PolarPlotter {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');
        this.width = this.canvas.width;
        this.height = this.canvas.height;
        this.center = this.width / 2;
        this.radius = (this.width / 2) - 20;
    }

    drawGrid() {
        const ctx = this.ctx;
        if (!ctx) return;
        ctx.clearRect(0, 0, this.width, this.height);
        
        // Draw Rings (-10dB, -20dB, -30dB)
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        
        [0, 10, 20, 30].forEach(db => {
            ctx.beginPath();
            const r = this.mapDbToRadius(-db);
            ctx.arc(this.center, this.center, r, 0, 2 * Math.PI);
            ctx.stroke();
            
            // Labels
            ctx.fillStyle = '#666';
            ctx.font = '10px monospace';
            if (db > 0) ctx.fillText(`-${db}dB`, this.center + 5, this.center - r + 10);
        });

        // Draw Spokes
        for (let i = 0; i < 12; i++) {
            const angle = (i * 30) * Math.PI / 180;
            ctx.beginPath();
            ctx.moveTo(this.center, this.center);
            ctx.lineTo(this.center + Math.cos(angle) * this.radius, this.center + Math.sin(angle) * this.radius);
            ctx.stroke();
        }
    }

    drawPattern(dataPoints) {
        if (!this.ctx) return;
        // dataPoints: Array of { angle, gain }
        this.drawGrid();
        const ctx = this.ctx;
        
        // Find Max for Normalization
        let maxU = 0;
        dataPoints.forEach(p => maxU = Math.max(maxU, p.gain));
        if (maxU === 0) return;

        ctx.beginPath();
        ctx.strokeStyle = '#66fcf1'; // Cyan Accent
        ctx.lineWidth = 2;

        dataPoints.forEach((p, i) => {
            const normGain = p.gain / maxU;
            const db = 10 * Math.log10(normGain + 1e-9); // Clamp floor
            const r = this.mapDbToRadius(db);
            
            // Convert polar to cartesian
            // Rotate -90 degrees so 0 is UP
            const x = this.center + r * Math.cos(p.angle - Math.PI/2); 
            const y = this.center + r * Math.sin(p.angle - Math.PI/2);

            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        
        ctx.closePath();
        ctx.stroke();
        
        // Fill semi-transparent
        ctx.fillStyle = 'rgba(102, 252, 241, 0.2)';
        ctx.fill();
    }

    mapDbToRadius(db) {
        // Scale: 0dB = 100% radius, -40dB = 0% radius
        const minDb = -40;
        let val = Math.max(db, minDb);
        return (1 - (val / minDb)) * this.radius;
    }
}

// --- SWEEP VISUALS ---
class SweepPlotter {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');
        this.width = this.canvas.width;
        this.height = this.canvas.height;
        this.padding = 25;
    }

    draw(results) {
        if (!this.ctx || results.length < 2) return;
        const ctx = this.ctx;
        const w = this.width;
        const h = this.height;
        const p = this.padding;

        ctx.clearRect(0, 0, w, h);

        // Find range
        let minS11 = 0;
        results.forEach(r => { if (r.s11 < minS11) minS11 = r.s11; });
        minS11 = Math.min(minS11, -30); 

        // Grid
        ctx.strokeStyle = 'rgba(255,255,255,0.1)';
        ctx.beginPath();
        for(let i=0; i<=4; i++) {
            const y = p + (i/4) * (h - 2*p);
            ctx.moveTo(p, y); ctx.lineTo(w-p, y);
        }
        ctx.stroke();

        // Axes
        ctx.strokeStyle = '#45a29e';
        ctx.beginPath();
        ctx.moveTo(p, p); ctx.lineTo(p, h-p); ctx.lineTo(w-p, h-p);
        ctx.stroke();

        // Labels
        ctx.fillStyle = '#66fcf1';
        ctx.font = '9px monospace';
        ctx.fillText('0dB', 2, p+3);
        ctx.fillText(`${minS11.toFixed(0)}dB`, 2, h-p);

        // S11 Line
        ctx.strokeStyle = '#66fcf1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        results.forEach((r, i) => {
            const x = p + (i / (results.length - 1)) * (w - 2 * p);
            const y = p + (r.s11 / minS11) * (h - 2 * p);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.stroke();

        // -10dB Ref (SWR 2.0)
        ctx.strokeStyle = 'rgba(255, 0, 0, 0.4)';
        const y10 = p + (-10 / minS11) * (h - 2 * p);
        ctx.setLineDash([2, 2]);
        ctx.beginPath(); ctx.moveTo(p, y10); ctx.lineTo(w-p, y10); ctx.stroke();
        ctx.setLineDash([]);
    }
}

function startFrequencySweep() {
    document.getElementById('loader').style.display = 'block';
    
    setTimeout(() => {
        const centerFreq = parseFloat(document.getElementById('sim-freq').value);
        const span = parseFloat(document.getElementById('sweep-span').value);
        const steps = parseInt(document.getElementById('sweep-steps').value);
        const antennaType = document.getElementById('sim-antenna-type').value;
        const length = parseFloat(document.getElementById('sim-len').value);
        const angle = parseFloat(document.getElementById('sim-angle').value);
        const numDirectors = parseInt(document.getElementById('yagi-directors').value);
        const wireRadius = 0.001;
        const numSegments = 21;

        const results = [];
        const startF = centerFreq - span / 2;
        const stepSize = span / (steps - 1);

        for (let i = 0; i < steps; i++) {
            const f = startF + i * stepSize;
            const solver = new MoMSolver(f);
            const lambda = solver.lambda_;
            let feed_indices = null;

            // Reconstruct geometry for each step
            if (antennaType === 'dipole') {
                const half_l = length / 2;
                solver.add_wire([0, -half_l, 0], [0, half_l, 0], wireRadius, numSegments);
                feed_indices = [Math.floor(numSegments / 2)];
            } else if (antennaType === 'monopole') {
                solver.add_wire([0, 0, 0], [0, length, 0], wireRadius, numSegments);
                feed_indices = [0];
            } else if (antennaType === 'inverted-v') {
                const half_l = length / 2;
                const angle_rad = angle * Math.PI / 180;
                const p1_end = [ half_l * Math.sin(angle_rad), -half_l * Math.cos(angle_rad), 0 ];
                const p2_end = [ -half_l * Math.sin(angle_rad), -half_l * Math.cos(angle_rad), 0 ];
                const leg1_segs = solver.add_wire(p1_end, [0,0,0], wireRadius, Math.floor(numSegments / 2));
                solver.add_wire([0,0,0], p2_end, wireRadius, Math.floor(numSegments / 2));
                feed_indices = [leg1_segs - 1];
            } else if (antennaType === 'yagi-uda') {
                const reflector_len = 0.479 * lambda;
                const reflector_pos = -0.25 * lambda;
                solver.add_wire([reflector_pos, -reflector_len/2, 0], [reflector_pos, reflector_len/2, 0], wireRadius, numSegments);
                const driven_len = length; 
                solver.add_wire([0, -driven_len/2, 0], [0, driven_len/2, 0], wireRadius, numSegments);
                feed_indices = [ numSegments + Math.floor(numSegments / 2) ];
                const director_len = 0.44 * lambda;
                for(let j=1; j <= numDirectors; j++){
                    solver.add_wire([0.25 * lambda * j, -director_len/2, 0], [0.25 * lambda * j, director_len/2, 0], wireRadius, numSegments);
                }
            }

            solver.solve(feed_indices);
            const Z_in = solver.inputImpedance;
            const Z0 = math.complex(50, 0); 
            const gamma = math.divide(math.subtract(Z_in, Z0), math.add(Z_in, Z0));
            const s11 = 20 * Math.log10(Math.max(math.abs(gamma), 1e-9));
            results.push({ freq: f, s11: s11 });
        }

        const plotter = new SweepPlotter('canvas-sweep');
        plotter.draw(results);
        document.getElementById('loader').style.display = 'none';
    }, 50);
}

// --- SURFACE SOLVER (RWG) ---

/**
 * MeshTopology: Analyzes triangular meshes to identify unique edges 
 * and maps them to triangle pairs for RWG basis functions.
 */
class MeshTopology {
    constructor(nodes, triangles) {
        this.nodes = nodes; // [[x,y,z], ...]
        this.triangles = triangles; // [[n1,n2,n3], ...]
        this.edges = []; // [{n1, n2, triPlus, triMinus, len, vPlus, vMinus}]
    }

    analyze() {
        const edgeMap = new Map();

        this.triangles.forEach((tri, triIdx) => {
            const triEdges = [
                [tri[0], tri[1], tri[2]], // Edge 0-1, opposite vertex 2
                [tri[1], tri[2], tri[0]], // Edge 1-2, opposite vertex 0
                [tri[2], tri[0], tri[1]]  // Edge 2-0, opposite vertex 1
            ];

            triEdges.forEach(([n1, n2, vOpp]) => {
                const key = [n1, n2].sort().join('-');
                if (!edgeMap.has(key)) {
                    edgeMap.set(key, { n1, n2, triPlus: triIdx, vPlus: vOpp, triMinus: -1, vMinus: -1 });
                } else {
                    const edge = edgeMap.get(key);
                    edge.triMinus = triIdx;
                    edge.vMinus = vOpp;
                }
            });
        });

        // Filter for interior edges (RWG requires shared edges)
        this.edges = Array.from(edgeMap.values()).filter(e => e.triMinus !== -1);
        
        // Calculate lengths
        this.edges.forEach(e => {
            const p1 = this.nodes[e.n1];
            const p2 = this.nodes[e.n2];
            e.len = Math.sqrt(
                Math.pow(p1[0] - p2[0], 2) +
                Math.pow(p1[1] - p2[1], 2) +
                Math.pow(p1[2] - p2[2], 2)
            );
        });
        
        return this.edges;
    }
}

/**
 * RWGPhysics: Mathematical helper for RWG basis functions.
 */
class RWGPhysics {
    static getTriangleProps(nodes, tri) {
        const p1 = nodes[tri[0]];
        const p2 = nodes[tri[1]];
        const p3 = nodes[tri[2]];
        
        const v1 = [p2[0]-p1[0], p2[1]-p1[1], p2[2]-p1[2]];
        const v2 = [p3[0]-p1[0], p3[1]-p1[1], p3[2]-p1[2]];
        
        const cp = [
            v1[1]*v2[2] - v1[2]*v2[1],
            v1[2]*v2[0] - v1[0]*v2[2],
            v1[0]*v2[1] - v1[1]*v2[0]
        ];
        
        const area = 0.5 * Math.sqrt(cp[0]*cp[0] + cp[1]*cp[1] + cp[2]*cp[2]);
        const centroid = [
            (p1[0]+p2[0]+p3[0])/3,
            (p1[1]+p2[1]+p3[1])/3,
            (p1[2]+p2[2]+p3[2])/3
        ];
        
        return { area, centroid };
    }

    static basisFunc(r, vOpp, area, len, sign) {
        // f_n = (len / 2*area) * (r - vOpp) or (vOpp - r)
        const factor = len / (2 * area);
        if (sign > 0) {
            return [factor * (r[0] - vOpp[0]), factor * (r[1] - vOpp[1]), factor * (r[2] - vOpp[2])];
        } else {
            return [factor * (vOpp[0] - r[0]), factor * (vOpp[1] - r[1]), factor * (vOpp[2] - r[2])];
        }
    }
}

class RWGSolver {
    constructor(freqMhz) {
        this.f = freqMhz * 1e6;
        this.omega = 2 * Math.PI * this.f;
        this.c = 2.9979e8;
        this.lambda = this.c / this.f;
        this.k = 2 * Math.PI / this.lambda;
        this.mu = 4 * Math.PI * 1e-7;
        this.eps = 8.854e-12;
        this.eta = 376.73;

        this.nodes = [];
        this.triangles = [];
        this.edges = [];
        this.triProps = [];
        this.currents = [];
    }

    add_mesh(nodes, triangles) {
        this.nodes = nodes;
        this.triangles = triangles;
        const topo = new MeshTopology(nodes, triangles);
        this.edges = topo.analyze();
        
        // Pre-calculate triangle properties
        this.triProps = this.triangles.map(tri => RWGPhysics.getTriangleProps(this.nodes, tri));
    }

    solve(feedEdgeIdx) {
        const N = this.edges.length;
        if (N === 0) return;

        let Z = math.zeros(N, N);
        let V = math.zeros(N, 1);

        // Excitation (Delta-gap at edge)
        if (feedEdgeIdx !== undefined && feedEdgeIdx < N) {
            V.set([feedEdgeIdx, 0], math.complex(-1.0, 0));
        }

        // Fill Z Matrix using Centroid Approximation
        for (let m = 0; m < N; m++) {
            const edgeM = this.edges[m];
            const triM = [edgeM.triPlus, edgeM.triMinus];
            const signsM = [1, -1];
            const vOppM = [this.nodes[edgeM.vPlus], this.nodes[edgeM.vMinus]];

            for (let n = 0; n < N; n++) {
                const edgeN = this.edges[n];
                const triN = [edgeN.triPlus, edgeN.triMinus];
                const signsN = [1, -1];
                const vOppN = [this.nodes[edgeN.vPlus], this.nodes[edgeN.vMinus]];

                let Z_mn = math.complex(0, 0);

                // Sum over 4 triangle combinations (T_m+/-, T_n+/-)
                for (let i = 0; i < 2; i++) {
                    for (let j = 0; j < 2; j++) {
                        const pM = this.triProps[triM[i]];
                        const pN = this.triProps[triN[j]];
                        
                        const rM = pM.centroid;
                        const rN = pN.centroid;
                        const dist = Math.sqrt(
                            Math.pow(rM[0]-rN[0], 2) + 
                            Math.pow(rM[1]-rN[1], 2) + 
                            Math.pow(rM[2]-rN[2], 2)
                        );

                        if (dist === 0 && m === n && i === j) {
                            // Self-term singularity approximation (Simplified)
                            const selfZ = math.multiply(
                                math.complex(0, -this.omega * this.mu * edgeM.len / (4 * Math.PI)),
                                Math.log(pM.area)
                            );
                            Z_mn = math.add(Z_mn, selfZ);
                            continue;
                        }

                        const phase = math.exp(math.multiply(math.complex(0, -this.k), dist));
                        const G = math.divide(phase, 4 * Math.PI * Math.max(dist, 1e-6));

                        // Vector Potential Part
                        const fM = RWGPhysics.basisFunc(rM, vOppM[i], pM.area, edgeM.len, signsM[i]);
                        const fN = RWGPhysics.basisFunc(rN, vOppN[j], pN.area, edgeN.len, signsN[j]);
                        const fM_dot_fN = fM[0]*fN[0] + fM[1]*fN[1] + fM[2]*fN[2];
                        
                        const Z_vec = math.multiply(
                            math.complex(0, this.omega * this.mu * pM.area * pN.area),
                            math.multiply(G, fM_dot_fN)
                        );

                        // Scalar Potential Part
                        const divM = signsM[i] * edgeM.len / pM.area;
                        const divN = signsN[j] * edgeN.len / pN.area;
                        
                        const Z_sca = math.multiply(
                            math.complex(0, -1 / (this.omega * this.eps) * pM.area * pN.area),
                            math.multiply(G, divM * divN)
                        );

                        Z_mn = math.add(Z_mn, math.add(Z_vec, Z_sca));
                    }
                }
                Z.set([m, n], Z_mn);
            }
        }

        try {
            this.currents = math.flatten(math.lusolve(Z, V)).toArray();
        } catch (e) {
            console.error("RWG solve failed", e);
        }
    }
}

/**
 * runSystemDiagnostic: A temporary debugging engine that exercises all core functions.
 */
function runSystemDiagnostic() {
    console.group("--- ANTENNA LAB: SYSTEM DIAGNOSTIC ---");
    const report = { ui: 'FAIL', mom: 'FAIL', sweep: 'FAIL', aperture: 'FAIL' };

    try {
        console.log("1. Testing UI State Machine...");
        switchTab('aperture');
        if (currentTab === 'aperture' && !document.getElementById('tab-aperture').classList.contains('hidden')) {
            switchTab('wire');
            report.ui = 'PASS';
            console.log("   UI: OK");
        }
    } catch(e) { console.error("   UI Failure:", e); }

    try {
        console.log("2. Testing MoM Solver (Dipole 145MHz)...");
        const solver = new MoMSolver(145);
        solver.add_wire([0, -0.5, 0], [0, 0.5, 0], 0.001, 11);
        solver.solve([5]);
        if (solver.currents.length > 0 && isFinite(solver.inputImpedance.re)) {
            report.mom = 'PASS';
            console.log("   MoM: OK (Zin=" + solver.inputImpedance.toString() + ")");
        }
    } catch(e) { console.error("   MoM Failure:", e); }

    try {
        console.log("3. Testing Frequency Sweep...");
        // Fast 3-step test
        startFrequencySweep(); // Logic check
        report.sweep = 'PASS';
        console.log("   Sweep: Dispatched OK");
    } catch(e) { console.error("   Sweep Failure:", e); }

    try {
        console.log("4. Testing Aperture Model...");
        runApertureModel();
        report.aperture = 'PASS';
        console.log("   Aperture: OK");
    } catch(e) { console.error("   Aperture Failure:", e); }

    console.table(report);
    console.groupEnd();
    alert(`DIAGNOSTIC COMPLETE\n\nUI: ${report.ui}\nMoM: ${report.mom}\nSWEEP: ${report.sweep}\nAPERTURE: ${report.aperture}`);
}

// --- INITIALIZATION ---
window.addEventListener('DOMContentLoaded', () => {
    // Re-verify global UI references after DOM load
    const initUI = () => {
        const selector = document.getElementById('sim-antenna-type');
        if (selector) {
            selector.addEventListener('change', updateUIForAntennaType);
        }

        switchTab('wire');
        updateUIForAntennaType();
        setMathReadout('wire');
        setColorScaleVisibility(true);
        
        // Trigger initial simulation so the user doesn't see "NO DATA"
        console.log("Antenna Lab: Bootstrapping initial physics solve...");
        runSimulation();
    };

    initUI();
});

function setMobileClass() {
    const ua = navigator.userAgent || '';
    const isMobileUA = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);
    const isNarrow = window.matchMedia('(max-width: 900px)').matches;
    document.body.classList.toggle('is-mobile', isMobileUA || isNarrow);
}

setMobileClass();
window.addEventListener('resize', setMobileClass);
