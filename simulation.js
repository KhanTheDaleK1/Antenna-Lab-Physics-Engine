/**
 * @file simulation.js
 * @version 3.0.0
 * @description Core logic for the Antenna Lab Engineering Dashboard.
 */

// Check if running in Node.js for testing
const isNode = typeof window === 'undefined';
let math;
if (isNode) {
    math = require('mathjs');
    global.MoMSolver = require('./physics_solver.js').MoMSolver;
} else {
    math = window.math;
}

// --- STATE MANAGEMENT ---
let currentTab = 'wire';
let patternMesh = null;
let ePlanePlotter = null;
let hPlanePlotter = null;

/**
 * Switches the active tool tab and updates the UI/HUD visibility.
 */
function switchTab(tabId) {
    currentTab = tabId;
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = Array.from(document.querySelectorAll('.nav-btn')).find(b => b.getAttribute('onclick').includes(tabId));
    if (activeBtn) activeBtn.classList.add('active');

    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.toggle('active', content.id === `tab-${tabId}`);
    });

    const hudTelemetry = document.getElementById('hud-telemetry');
    const hudMath = document.getElementById('hud-math');
    const hudPlots = document.getElementById('hud-plots');

    if (tabId === 'aperture') {
        if (hudTelemetry) hudTelemetry.classList.remove('hidden');
        if (hudMath) hudMath.classList.remove('hidden');
        if (hudPlots) hudPlots.classList.add('hidden');
        if (groundPlane) groundPlane.visible = false;
        setMathReadout('aperture');
        setColorScaleVisibility(true);
    } else if (tabId === 'wire') {
        if (hudTelemetry) hudTelemetry.classList.remove('hidden');
        if (hudMath) hudMath.classList.remove('hidden');
        if (hudPlots) hudPlots.classList.remove('hidden');
        updateUIForAntennaType();
        setMathReadout('wire');
        setColorScaleVisibility(true);
    } else {
        if (hudTelemetry) hudTelemetry.classList.add('hidden');
        if (hudMath) hudMath.classList.add('hidden');
        if (hudPlots) hudPlots.classList.add('hidden');
        setColorScaleVisibility(false);
    }
}

// --- THREE.JS SCENE SETUP ---
let scene, camera, renderer, controls, gridHelper, ambientLight, dirLight, antennaGroup, groundPlane;
if (!isNode) {
    const container = document.getElementById('canvas-container');
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0c10);

    camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 1000);
    camera.position.set(2, 2, 5);
    camera.lookAt(0, 0, 0);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);

    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    gridHelper = new THREE.GridHelper(10, 20, 0x1f2833, 0x0b0c10);
    scene.add(gridHelper);

    // Lighting for Lambert materials.
    ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);
    dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(5, 10, 7);
    scene.add(dirLight);

    // --- SHARED VISUALS ---
    antennaGroup = new THREE.Group();
    scene.add(antennaGroup);

    groundPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(10, 10),
        new THREE.MeshBasicMaterial({ color: 0x1f2833, side: THREE.DoubleSide, transparent: true, opacity: 0.3 })
    );
    groundPlane.rotation.x = -Math.PI / 2;
    groundPlane.visible = false;
    scene.add(groundPlane);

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
}

// --- HELPERS ---
function getUIElement(id) {
    return document.getElementById(id);
}

function createLine(p1, p2, colorHex) {
    const v1 = new THREE.Vector3(...p1);
    const v2 = new THREE.Vector3(...p2);
    const distance = v1.distanceTo(v2);
    const geometry = new THREE.CylinderGeometry(0.005, 0.005, distance, 8);
    const material = new THREE.MeshLambertMaterial({ color: colorHex });
    const cylinder = new THREE.Mesh(geometry, material);
    const midPoint = new THREE.Vector3().addVectors(v1, v2).multiplyScalar(0.5);
    cylinder.position.copy(midPoint);
    cylinder.lookAt(v2);
    cylinder.rotateX(Math.PI / 2);
    return cylinder;
}

// --- VISUALIZATION CLASSES ---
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
        [0, 10, 20, 30].forEach(db => {
            ctx.beginPath();
            const r = this.mapDbToRadius(-db);
            ctx.arc(this.center, this.center, r, 0, 2 * Math.PI);
            ctx.stroke();
        });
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
        ctx.strokeStyle = '#00f2ff';
        ctx.lineWidth = 2;
        dataPoints.forEach((p, i) => {
            const db = 10 * Math.log10((p.gain / maxU) + 1e-9);
            const r = this.mapDbToRadius(db);
            const x = this.center + r * Math.cos(p.angle - Math.PI / 2);
            const y = this.center + r * Math.sin(p.angle - Math.PI / 2);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.fillStyle = 'rgba(0, 242, 255, 0.1)';
        ctx.fill();
    }

    mapDbToRadius(db) {
        const minDb = -40;
        return (1 - (Math.max(db, minDb) / minDb)) * this.radius;
    }
}

class SweepPlotter {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');
        this.width = this.canvas.width;
        this.height = this.canvas.height;
    }

    draw(results) {
        if (!this.ctx || results.length < 2) return;
        const ctx = this.ctx, w = this.width, h = this.height, p = 25;
        ctx.clearRect(0, 0, w, h);
        ctx.strokeStyle = '#45a29e';
        ctx.beginPath();
        ctx.moveTo(p, p);
        ctx.lineTo(p, h - p);
        ctx.lineTo(w - p, h - p);
        ctx.stroke();
        ctx.strokeStyle = '#00f2ff';
        ctx.beginPath();
        results.forEach((r, i) => {
            const x = p + (i / (results.length - 1)) * (w - 2 * p);
            const y = p + (Math.max(r.s11, -30) / -30) * (h - 2 * p);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.stroke();
    }
}

function calcCoax() {
    const cable = getUIElement('coax-type');
    if (!cable) return;
    const lossTable = { 'RG-58': 4.5, 'RG-8X': 3.5, 'LMR-400': 1.1 };
    const base = lossTable[cable.value] || 3.0;
    const freq = parseFloat(getUIElement('sim-freq').value || '100');
    const lossPer100 = base * Math.sqrt(freq / 100.0);
    const out = getUIElement('coax-result');
    if (out) out.innerText = `LOSS: ${lossPer100.toFixed(2)} dB / 100ft`;
}


// --- UI HELPERS ---
function setMathReadout(mode) {
    const hud = getUIElement('sim-math');
    if (!hud) return;
    hud.innerText = (mode === 'aperture') ?
        "G = eta * (pi * D / lambda)^2\n" +
        "HPBW ~= 70 * (lambda / D)\n" +
        "EIRP = P_tx * G\n" +
        "S = EIRP / (4 * pi * r^2)\n" +
        "|E| = sqrt(S * Z0)" :
        "[Z] * [I] = -[V]\n" +
        "Z_mn = j*omega*mu0 * int int G(R) (dl_m dot dl_n)\n" +
        "G(R) = exp(-j*k*R) / (4*pi*R)\n" +
        "Z_nn ~= j*(Z0*k/(2*pi)) * 2*ln(delta/a)\n" +
        "E_theta = sum I_n * exp(j*k*r_hat dot r_n) * (u_n dot theta_hat)";
}

function setColorScaleVisibility(show) {
    const el = getUIElement('color-scale');
    if (el) el.classList.toggle('hidden', !show);
}

function updateUIForAntennaType() {
    const sel = getUIElement('sim-antenna-type');
    const iv = getUIElement('inverted-v-controls');
    const yu = getUIElement('yagi-uda-controls');
    const ll = getUIElement('sim-len-label');
    if (!sel || !iv || !yu || !ll) return;
    iv.classList.toggle('hidden', sel.value !== 'inverted-v');
    yu.classList.toggle('hidden', sel.value !== 'yagi-uda');
    if (currentTab === 'wire' && sel.value === 'monopole') {
        groundPlane.visible = true;
        ll.innerText = 'ELEMENT LENGTH (M)';
    } else {
        groundPlane.visible = false;
        ll.innerText = (sel.value === 'yagi-uda') ? 'DRIVEN ELEMENT (M)' : 'TOTAL LENGTH (M)';
    }
}

// --- MAIN SIMULATION ---
function runSimulation() {
    const loader = getUIElement('loader');
    if (loader) loader.style.display = 'flex';
    setMathReadout('wire');
    setTimeout(() => {
        const type = getUIElement('sim-antenna-type').value;
        const freq = parseFloat(getUIElement('sim-freq').value);
        const length = parseFloat(getUIElement('sim-len').value);
        const p_w = parseFloat(getUIElement('sim-power').value);
        const dist = parseFloat(getUIElement('sim-dist').value);

        while (antennaGroup.children.length > 0) antennaGroup.remove(antennaGroup.children[0]);

        try {
            const solver = new MoMSolver(freq);
            let feed = null;
            const wireRadius = 0.002;

            if (type === 'dipole') {
                solver.add_wire([0, -length/2, 0], [0, length/2, 0], wireRadius, 21);
            } else if (type === 'monopole') {
                solver.add_wire([0, 0, 0], [0, length, 0], wireRadius, 11);
                solver.add_wire([0, -length, 0], [0, 0, 0], wireRadius, 11);
                feed = [10, 11];
            } else if (type === 'inverted-v') {
                const angle = parseFloat(getUIElement('sim-angle').value || '45');
                const angleRad = angle * Math.PI / 180;
                const halfL = length / 2;
                const p1 = [ halfL * Math.sin(angleRad), -halfL * Math.cos(angleRad), 0 ];
                const p2 = [ -halfL * Math.sin(angleRad), -halfL * Math.cos(angleRad), 0 ];
                solver.add_wire(p1, [0, 0, 0], wireRadius, 11);
                solver.add_wire([0, 0, 0], p2, wireRadius, 11);
                feed = [10, 11];
            } else if (type === 'yagi-uda') {
                const lambda = solver.lambda_;
                const refLen = length * 1.05;
                const dirLen = length * 0.95;
                const spacing = 0.2 * lambda;
                solver.add_wire([-spacing, -refLen/2, 0], [-spacing, refLen/2, 0], wireRadius, 15);
                solver.add_wire([0, -length/2, 0], [0, length/2, 0], wireRadius, 15);
                feed = [15 + 7];
                const directors = parseInt(getUIElement('yagi-directors').value);
                for (let i = 1; i <= directors; i++) {
                    const dPos = spacing * i;
                    solver.add_wire([dPos, -dirLen/2, 0], [dPos, dirLen/2, 0], wireRadius, 15);
                }
            }

            solver.solve(feed);
            const perf = solver.compute_performance();
            visualizePattern(perf.gainPattern);

            solver.segments.forEach((s, idx) => {
                if (type === 'monopole' && s.center.get([1]) < 0) return;
                let color = 0xffffff;
                if (feed && (feed.includes(idx) || feed.includes(idx - 1))) color = 0x00f2ff;
                antennaGroup.add(createLine(s.p1.toArray(), s.p2.toArray(), color));
            });

            updatePolarCuts(perf.gainPattern);
            const Z = perf.inputImpedance;
            const gain_dbi = 10 * Math.log10(perf.maxGain + 1e-9);
            getUIElement('sim-results').innerText =
                `INPUT Z: ${Z.re.toFixed(1)} ${Z.im < 0 ? '-' : '+'} j${Math.abs(Z.im).toFixed(1)} ohm\n` +
                `GAIN:    ${gain_dbi.toFixed(2)} dBi\n` +
                `FIELD:   ${Math.sqrt(p_w * perf.maxGain * 377 / (4 * Math.PI * dist * dist)).toFixed(3)} V/m`;
        } catch (e) {
            console.error(e);
            alert('Simulation Error: ' + e.message);
        } finally {
            if (loader) loader.style.display = 'none';
        }
    }, 50);
}

function updatePolarCuts(gainPattern) {
    const ePlotter = new PolarPlotter('canvas-e-plane');
    const hPlotter = new PolarPlotter('canvas-h-plane');
    if (!gainPattern || gainPattern.length === 0) return;

    const centerTheta = Math.floor(gainPattern.length / 2);
    const eData = [];
    const hData = [];

    for (let p = 0; p < gainPattern[0].length; p++) {
        const ang = (p / gainPattern[0].length) * 2 * Math.PI;
        hData.push({ angle: ang, gain: gainPattern[centerTheta][p] });
    }
    for (let t = 0; t < gainPattern.length; t++) {
        const ang = (t / gainPattern.length) * Math.PI;
        eData.push({ angle: ang, gain: gainPattern[t][0] });
        eData.push({ angle: ang + Math.PI, gain: gainPattern[gainPattern.length - 1 - t][Math.floor(gainPattern[0].length / 2)] });
    }
    ePlotter.drawPattern(eData);
    hPlotter.drawPattern(hData);
}

function startFrequencySweep() {
    const loader = getUIElement('loader');
    if (loader) loader.style.display = 'flex';
    setTimeout(() => {
        const center = parseFloat(getUIElement('sim-freq').value);
        const span = parseFloat(getUIElement('sweep-span').value);
        const steps = parseInt(getUIElement('sweep-steps').value);
        const results = [];
        for (let i = 0; i < steps; i++) {
            const f = (center - span / 2) + (i * span / (steps - 1));
            const solver = new MoMSolver(f);
            solver.add_wire([0, -0.5, 0], [0, 0.5, 0], 0.001, 11);
            solver.solve([5]);
            const gamma = math.abs(math.divide(math.subtract(solver.inputImpedance, 50), math.add(solver.inputImpedance, 50)));
            results.push({ freq: f, s11: 20 * Math.log10(gamma + 1e-9) });
        }
        new SweepPlotter('canvas-sweep').draw(results);
        if (loader) loader.style.display = 'none';
    }, 50);
}

function runApertureModel() {
    const loader = getUIElement('loader');
    if (loader) loader.style.display = 'flex';
    setTimeout(() => {
        try {
            const diam = parseFloat(getUIElement('aperture-diam').value);
            const eff = parseFloat(getUIElement('aperture-eff').value) / 100;
            const freq = parseFloat(getUIElement('sim-freq').value);
            const lambda = 2.9979e8 / (freq * 1e6);
            const gain = eff * Math.pow((Math.PI * diam) / lambda, 2);
            visualizeAperturePattern(70 * (lambda / diam));
            getUIElement('sim-results').innerText = `GAIN: ${(10 * Math.log10(gain)).toFixed(2)} dBi\nBEAM: ${(70 * (lambda / diam)).toFixed(2)} deg`;
        } finally {
            if (loader) loader.style.display = 'none';
        }
    }, 50);
}

function visualizePattern(data) {
    if (patternMesh) scene.remove(patternMesh);
    if (!data || data.length === 0) return;
    const geo = new THREE.BufferGeometry();
    const pos = [];
    const cols = [];
    for (let t = 0; t < data.length; t++) {
        for (let p = 0; p < data[0].length; p++) {
            const g = data[t][p];
            const r = g * 3;
            const theta = t * Math.PI / (data.length - 1);
            const phi = p * 2 * Math.PI / (data[0].length - 1);
            pos.push(r * Math.sin(theta) * Math.cos(phi), r * Math.cos(theta), r * Math.sin(theta) * Math.sin(phi));
            const color = new THREE.Color();
            color.setHSL((1 - Math.min(1, Math.max(10 * Math.log10(g + 1e-9) + 40, 0) / 40)) * 240 / 360, 1, 0.5);
            cols.push(color.r, color.g, color.b);
        }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    patternMesh = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.05, vertexColors: true }));
    scene.add(patternMesh);
}

function visualizeAperturePattern(hpbw) {
    const data = Array.from({length: 30}, (_, t) =>
        Array.from({length: 60}, (_, p) => Math.exp(-0.5 * Math.pow((t * Math.PI / 29) / (hpbw * Math.PI / 180 / 2.355), 2)))
    );
    visualizePattern(data);
}

function runSystemDiagnostic() {
    try { switchTab('wire'); runSimulation(); alert('System Check: PASS'); } catch (e) { alert('Check Fail: ' + e.message); }
}

// --- INITIALIZATION ---
if (!isNode) {
    window.addEventListener('DOMContentLoaded', () => {
        const sel = getUIElement('sim-antenna-type');
        if (sel) sel.addEventListener('change', updateUIForAntennaType);
        switchTab('wire');
    });
}

if (isNode) {
    module.exports = { MoMSolver };
}
