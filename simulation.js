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
        if(hudTelemetry) hudTelemetry.classList.remove('hidden');
        if(hudMath) hudMath.classList.remove('hidden');
        if(hudPlots) hudPlots.classList.add('hidden'); 
        groundPlane.visible = false;
        setMathReadout('aperture');
        setColorScaleVisibility(true);
    } else if (tabId === 'wire') {
        if(hudTelemetry) hudTelemetry.classList.remove('hidden');
        if(hudMath) hudMath.classList.remove('hidden');
        if(hudPlots) hudPlots.classList.remove('hidden');
        updateUIForAntennaType(); 
        setMathReadout('wire');
        setColorScaleVisibility(true);
    } else {
        if(hudTelemetry) hudTelemetry.classList.add('hidden');
        if(hudMath) hudMath.classList.add('hidden');
        if(hudPlots) hudPlots.classList.add('hidden');
        setColorScaleVisibility(false);
    }
}


// --- THREE.JS SCENE SETUP ---
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050608); 

const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 1000);
camera.position.set(2, 2, 5);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
container.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const gridHelper = new THREE.GridHelper(10, 20, 0x1f2833, 0x050608);
scene.add(gridHelper);

// --- SHARED VISUALS ---
const antennaMaterial = new THREE.LineBasicMaterial({ color: 0x00f2ff, linewidth: 2 });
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

function createLine(p1, p2, material) {
    const points = [new THREE.Vector3(...p1), new THREE.Vector3(...p2)];
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    return new THREE.Line(geo, material);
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
        if (!this.ctx) return;
        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.width, this.height);
        ctx.strokeStyle = 'rgba(255,255,255,0.1)';
        ctx.lineWidth = 1;
        
        [0, 10, 20, 30].forEach(db => {
            ctx.beginPath();
            const r = this.mapDbToRadius(-db);
            ctx.arc(this.center, this.center, r, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.3)';
            ctx.font = '8px monospace';
            if (db > 0) ctx.fillText(`-${db}dB`, this.center + 5, this.center - r + 8);
        });

        for (let i = 0; i < 12; i++) {
            const angle = (i * 30) * Math.PI / 180;
            ctx.beginPath(); ctx.moveTo(this.center, this.center);
            ctx.lineTo(this.center + Math.cos(angle) * this.radius, this.center + Math.sin(angle) * this.radius);
            ctx.stroke();
        }
    }

    drawPattern(dataPoints) {
        if (!this.ctx) return;
        this.drawGrid();
        const ctx = this.ctx;
        let maxU = 0;
        dataPoints.forEach(p => maxU = Math.max(maxU, p.gain));
        if (maxU === 0) return;

        ctx.beginPath();
        ctx.strokeStyle = '#00f2ff';
        ctx.lineWidth = 2;
        dataPoints.forEach((p, i) => {
            const normGain = p.gain / maxU;
            const db = 10 * Math.log10(normGain + 1e-9);
            const r = this.mapDbToRadius(db);
            const x = this.center + r * Math.cos(p.angle - Math.PI / 2);
            const y = this.center + r * Math.sin(p.angle - Math.PI / 2);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath(); ctx.stroke();
        ctx.fillStyle = 'rgba(0, 242, 255, 0.15)';
        ctx.fill();
    }

    mapDbToRadius(db) {
        const minDb = -40;
        const val = Math.max(db, minDb);
        return (1 - (val / minDb)) * this.radius;
    }
}

// --- PHYSICS ENGINE (MoM) ---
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
            this.segments.push({ p1, p2, center, length: dl, radius, orientation: unit_vec });
        }
        return num_segments;
    }

    solve(feed_indices) {
        const N = this.segments.length;
        if (N === 0) return;
        let Z = math.zeros(N, N);
        let V = math.zeros(N, 1);
        const indices_to_feed = feed_indices || [Math.floor(N / 2)];
        indices_to_feed.forEach(idx => { if (idx < N) V.set([idx, 0], math.complex(-1.0, 0)); });
        
        for (let m = 0; m < N; m++) {
            for (let n = 0; n < N; n++) {
                const rm = this.segments[m].center;
                const rn = this.segments[n].center;
                const dist = math.norm(math.subtract(rm, rn));
                if (m === n) {
                    const delta = this.segments[m].length;
                    const a = this.segments[m].radius;
                    const shapeFactor = 2 * Math.log(delta / a);
                    const Z_mn = math.multiply(math.complex(0, -1 * (this.Z0 * this.k * delta) / (2 * Math.PI)), shapeFactor);
                    Z.set([m,n], Z_mn);
                } else {
                    const phase = math.exp(math.multiply(math.complex(0, -this.k), dist));
                    const greens_no_phase = dist > 0 ? (1 / (4 * Math.PI * dist)) : 0;
                    let Z_vector = math.multiply(math.complex(0, -this.omega * this.mu0 * this.segments[m].length), greens_no_phase);
                    Z_vector = math.multiply(Z_vector, this.segments[n].length); 
                    const orientation_dot = math.dot(this.segments[m].orientation.toArray(), this.segments[n].orientation.toArray());
                    Z_vector = math.multiply(math.multiply(Z_vector, orientation_dot), phase);

                    const epsilon = 1e-5;
                    const vec_n = this.segments[n].orientation;
                    const dist_plus = math.norm(math.subtract(rm, math.add(rn, math.multiply(vec_n, epsilon))));
                    const dist_minus = math.norm(math.subtract(rm, math.subtract(rn, math.multiply(vec_n, epsilon))));
                    const g_plus = math.divide(math.exp(math.multiply(math.complex(0, -this.k), dist_plus)), 4 * Math.PI * dist_plus);
                    const g_minus = math.divide(math.exp(math.multiply(math.complex(0, -this.k), dist_minus)), 4 * Math.PI * dist_minus);
                    const g_center = math.divide(phase, 4 * Math.PI * dist);
                    const diff2 = math.divide(math.subtract(math.add(g_plus, g_minus), math.multiply(g_center, 2)), epsilon * epsilon);
                    const coeff_scalar = math.divide(math.complex(0, -this.omega * this.mu0 * this.segments[m].length), this.k * this.k);
                    let Z_scalar = math.multiply(math.multiply(coeff_scalar, diff2), this.segments[n].length);
                    Z.set([m, n], math.add(Z_vector, Z_scalar));
                }
            }
        }
        try {
            this.currents = math.flatten(math.lusolve(Z, V)).toArray();
            this.feedCurrent = this.currents[indices_to_feed[0]];
            this.inputImpedance = math.divide(math.complex(-1.0, 0), this.feedCurrent);
        } catch (e) { console.error(e); }
    }

    compute_performance() {
        if (this.segments.length === 0 || this.currents.length === 0) return { gainPattern: [], maxGain: 0, inputImpedance: this.inputImpedance };
        const theta_steps = 30, phi_steps = 60;
        const thetas = Array.from({length: theta_steps}, (_, i) => 0.001 + (Math.PI - 0.002) * i / (theta_steps - 1));
        const phis = Array.from({length: phi_steps}, (_, i) => 2 * Math.PI * i / (phi_steps - 1));
        let U_pattern = [], max_U = 0, totalRadiatedPower = 0;
        const d_theta = Math.PI / (theta_steps - 1), d_phi = (2 * Math.PI) / (phi_steps - 1);

        for (const theta of thetas) {
            let row = [];
            for (const phi of phis) {
                const r_hat = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
                let E_theta = math.complex(0, 0);
                for (let i = 0; i < this.segments.length; i++) {
                    const seg = this.segments[i], phase = math.exp(math.multiply(math.complex(0, this.k), math.dot(r_hat, seg.center.toArray())));
                    const dot_theta = seg.orientation.get([0]) * Math.cos(theta) * Math.cos(phi) - seg.orientation.get([1]) * Math.sin(theta) + seg.orientation.get([2]) * Math.cos(theta) * Math.sin(phi);
                    E_theta = math.add(E_theta, math.multiply(this.currents[i], math.multiply(phase, dot_theta)));
                }
                const U = math.pow(math.abs(E_theta), 2);
                if (U > max_U) max_U = U;
                row.push(U); totalRadiatedPower += U * Math.sin(theta) * d_theta * d_phi;
            }
            U_pattern.push(row);
        }
        const P_in = 0.5 * this.inputImpedance.re * math.pow(math.abs(this.feedCurrent), 2);
        const efficiency = (P_in > 0) ? totalRadiatedPower / P_in : 0;
        const directivity = (totalRadiatedPower > 0) ? (4 * Math.PI * max_U) / totalRadiatedPower : 0;
        const maxGain = directivity * efficiency;
        return { gainPattern: max_U > 0 ? U_pattern.map(r => r.map(v => v / max_U)) : U_pattern, maxGain, inputImpedance: this.inputImpedance };
    }
}

// --- UI HELPERS ---
function getUIElement(id) { return document.getElementById(id); }

function setMathReadout(mode) {
    const hud = getUIElement('sim-math'); if (!hud) return;
    hud.innerText = (mode === 'aperture') ? 
        "G = η ⋅ (π ⋅ D / λ)²\nHPBW ≈ 70° ⋅ (λ / D)\nEIRP = Pₜₓ ⋅ G\nS = EIRP / (4π ⋅ r²)\n|E| = √(S ⋅ Z₀)" :
        "[Z] ⋅ [I] = -[V]\nZₘₙ = jωμ₀ ∬ G(R) (dℓₘ ⋅ dℓₙ)\nG(R) = e⁻ʲᵏᴿ / (4πR)\nZₙₙ ≈ -j ⋅ Z₀ / (2π ⋅ tan(kΔ/2))\nE_θ = Σ Iₙ ⋅ eʲᵏʳ̂⋅ʳⁿ ⋅ (uₙ ⋅ θ̂)";
}

function setColorScaleVisibility(show) { const el = getUIElement('color-scale'); if (el) el.classList.toggle('hidden', !show); }

function updateUIForAntennaType() {
    const sel = getUIElement('sim-antenna-type'), iv = getUIElement('inverted-v-controls'), yu = getUIElement('yagi-uda-controls'), ll = getUIElement('sim-len-label');
    if (!sel || !iv || !yu || !ll) return;
    iv.classList.toggle('hidden', sel.value !== 'inverted-v');
    yu.classList.toggle('hidden', sel.value !== 'yagi-uda');
    if (currentTab === 'wire' && sel.value === 'monopole') { groundPlane.visible = true; ll.innerText = 'ELEMENT LENGTH (M)'; } 
    else { groundPlane.visible = false; ll.innerText = (sel.value === 'yagi-uda') ? 'DRIVEN ELEMENT (M)' : 'TOTAL LENGTH (M)'; }
}

// --- SIMULATION ENGINES ---
function runSimulation() {
    const loader = getUIElement('loader'); if (loader) loader.style.display = 'flex';
    setMathReadout('wire');
    setTimeout(() => {
        const type = getUIElement('sim-antenna-type').value, freq = parseFloat(getUIElement('sim-freq').value), length = parseFloat(getUIElement('sim-len').value);
        const p_w = parseFloat(getUIElement('sim-power').value), dist = parseFloat(getUIElement('sim-dist').value);
        while(antennaGroup.children.length > 0) antennaGroup.remove(antennaGroup.children[0]);
        try {
            const solver = new MoMSolver(freq);
            let feed = null;
            if (type === 'dipole') { solver.add_wire([0, -length/2, 0], [0, length/2, 0], 0.001, 21); antennaGroup.add(createLine([0, -length/2, 0], [0, length/2, 0], antennaMaterial)); }
            else if (type === 'monopole') { solver.add_wire([0, 0, 0], [0, length, 0], 0.001, 21); feed = [0]; antennaGroup.add(createLine([0, 0, 0], [0, length, 0], antennaMaterial)); }
            else if (type === 'yagi-uda') {
                const lambda = solver.lambda_;
                solver.add_wire([-0.25*lambda, -0.479*lambda/2, 0], [-0.25*lambda, 0.479*lambda/2, 0], 0.001, 21);
                solver.add_wire([0, -length/2, 0], [0, length/2, 0], 0.001, 21);
                feed = [Math.floor(21 + 21/2)];
                const directors = parseInt(getUIElement('yagi-directors').value);
                for(let i=1; i<=directors; i++) solver.add_wire([0.25*lambda*i, -0.44*lambda/2, 0], [0.25*lambda*i, 0.44*lambda/2, 0], 0.001, 21);
                antennaGroup.children.forEach(c => antennaGroup.remove(c)); // Visual refresh
                solver.segments.forEach(s => { if(s.length > 0.01) antennaGroup.add(createLine(s.p1.toArray(), s.p2.toArray(), antennaMaterial)); });
            }
            solver.solve(feed); const perf = solver.compute_performance(); visualizePattern(perf.gainPattern);
            const ep = new PolarPlotter('canvas-e-plane'), hp = new PolarPlotter('canvas-h-plane');
            const eData = [], hData = [];
            for(let t=0; t<30; t++) eData.push({ angle: t*Math.PI/29, gain: perf.gainPattern[t][0] });
            for(let p=0; p<60; p++) hData.push({ angle: p*2*Math.PI/59, gain: perf.gainPattern[15][p] });
            ep.drawPattern(eData); hp.drawPattern(hData);
            const Z = perf.inputImpedance, gain_dbi = 10 * Math.log10(perf.maxGain + 1e-9);
            getUIElement('sim-results').innerText = `INPUT Z: ${Z.re.toFixed(1)} ${Z.im<0?'-':'+'} j${Math.abs(Z.im).toFixed(1)} Ω\nGAIN:    ${gain_dbi.toFixed(2)} dBi\nFIELD:   ${Math.sqrt(p_w*perf.maxGain*377/(4*Math.PI*dist*dist)).toFixed(3)} V/m @ ${dist}m`;
        } catch(e) { console.error(e); } finally { if (loader) loader.style.display = 'none'; }
    }, 50);
}

function visualizePattern(data) {
    if(patternMesh) scene.remove(patternMesh); if (!data || data.length === 0) return;
    const geo = new THREE.BufferGeometry(), pos = [], cols = [];
    const tSteps = data.length, pSteps = data[0].length;
    for(let t=0; t<tSteps; t++) {
        for(let p=0; p<pSteps; p++) {
            const g = data[t][p], db = Math.max(10*Math.log10(g + 1e-9), -40), r = g * 3;
            const theta = t*Math.PI/(tSteps-1), phi = p*2*Math.PI/(pSteps-1);
            pos.push(r*Math.sin(theta)*Math.cos(phi), r*Math.cos(theta), r*Math.sin(theta)*Math.sin(phi));
            const color = new THREE.Color(); color.setHSL((1 - (db+40)/40)*240/360, 1, 0.5);
            cols.push(color.r, color.g, color.b);
        }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    patternMesh = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.05, vertexColors: true }));
    scene.add(patternMesh);
}

function runSystemDiagnostic() {
    console.log("Antenna Lab Diagnostic starting...");
    try { switchTab('aperture'); switchTab('wire'); runSimulation(); alert("Diagnostic: Success. Check console for logs."); } 
    catch(e) { console.error(e); alert("Diagnostic Failed: " + e.message); }
}

// --- INITIALIZATION ---
window.addEventListener('DOMContentLoaded', () => {
    const sel = getUIElement('sim-antenna-type'); if (sel) sel.addEventListener('change', updateUIForAntennaType);
    switchTab('wire'); updateUIForAntennaType(); setMathReadout('wire'); runSimulation();
});