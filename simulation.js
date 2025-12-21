/**
 * @file simulation.js
 * @description Core logic for the in-browser antenna simulation tool.
 * Handles tab navigation, MoM physics engine, aperture modeling, and 3D visualization.
 */

// --- STATE MANAGEMENT ---
let currentTab = 'wire';

/**
 * Switches the active tool tab.
 * @param {string} tabId - The ID suffix of the tab to switch to ('wire', 'aperture', 'toolbox').
 */
function switchTab(tabId) {
    currentTab = tabId;

    // Update Nav Buttons
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    // Find the button that calls this function with the matching arg
    const activeBtn = Array.from(document.querySelectorAll('.nav-btn')).find(b => b.getAttribute('onclick').includes(tabId));
    if (activeBtn) activeBtn.classList.add('active');

    // Update Tab Content
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));
    document.getElementById(`tab-${tabId}`).classList.add('active');

    // Manage HUD Visibility based on tab
    const apertureHud = document.getElementById('aperture-hud');
    const wireHud = document.querySelector('.hud-panel.left'); // Reusing sim-results container logic

    if (tabId === 'aperture') {
        apertureHud.style.display = 'block';
        wireHud.style.display = 'none';
        groundPlane.visible = false;
        // Optionally clear the scene when switching to aperture mode if desired
    } else if (tabId === 'wire') {
        apertureHud.style.display = 'none';
        wireHud.style.display = 'block';
        updateUIForAntennaType(); // Restore ground plane if needed
    } else {
        // Toolbox
        apertureHud.style.display = 'none';
        wireHud.style.display = 'none';
    }
}


// --- THREE.JS SCENE SETUP ---
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0c10); // Match CSS bg-color

const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 1000);
camera.position.set(2, 2, 5);
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
container.appendChild(renderer.domElement);

const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// Grid - Make it look more "sci-fi"
const gridHelper = new THREE.GridHelper(10, 20, 0x1f2833, 0x0b0c10);
scene.add(gridHelper);

// --- SHARED VISUALS ---
const antennaMaterial = new THREE.LineBasicMaterial({ color: 0x66fcf1, linewidth: 2 }); // Accent color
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

        let Z = math.zeros(N, N, 'complex');
        let V = math.zeros(N, 1, 'complex');

        const indices_to_feed = feed_indices || [Math.floor(N / 2)];
        indices_to_feed.forEach(idx => {
            if (idx < N) V.set([idx, 0], math.complex(1.0, 0));
        });
        
        // Simplified Pocklington
        for (let m = 0; m < N; m++) {
            for (let n = 0; n < N; n++) {
                const rm = this.segments[m].center;
                const rn = this.segments[n].center;
                const dist = math.norm(math.subtract(rm, rn));

                if (m === n) {
                    const a = this.segments[m].radius;
                    const l = this.segments[m].length;
                    Z.set([m,n], math.multiply(math.complex(0, (this.Z0 * this.k * l) / (2*Math.PI)), (math.log(l/a)-1)));
                } else {
                    const phase = math.exp(math.multiply(math.complex(0, -this.k), dist));
                    const greens = dist > 0 ? math.divide(phase, (4 * Math.PI * dist)) : 0;
                    let Z_mn = math.multiply(math.complex(0, this.omega * this.mu0 * this.segments[m].length), greens);
                    Z_mn = math.multiply(Z_mn, math.dot(this.segments[m].orientation.toArray(), this.segments[n].orientation.toArray()));
                    Z.set([m, n], Z_mn);
                }
            }
        }
        
        try {
            this.currents = math.flatten(math.lusolve(Z, V)).toArray();
            const feed_idx = indices_to_feed[0];
            this.feedCurrent = this.currents[feed_idx];
            this.inputImpedance = math.divide(math.complex(1.0, 0), this.feedCurrent);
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

        for (const theta of thetas) {
            let row = [];
            for (const phi of phis) {
                const r_hat = [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
                let E_theta = math.complex(0, 0);

                for (let i = 0; i < this.segments.length; i++) {
                    const seg = this.segments[i];
                    const I_i = this.currents[i];
                    const phase = math.exp(math.multiply(math.complex(0, this.k), math.dot(r_hat, seg.center.toArray())));
                    
                    const orientation_dot_theta_hat = seg.orientation.get([0]) * Math.cos(theta) * Math.cos(phi) + seg.orientation.get([1]) * Math.cos(theta) * Math.sin(phi) - seg.orientation.get([2]) * Math.sin(theta);
                    const E_i = math.multiply(I_i, phase * orientation_dot_theta_hat);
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


// --- INTERACTIVITY ---
const antennaTypeSelector = document.getElementById('sim-antenna-type');
const invertedVControls = document.getElementById('inverted-v-controls');
const yagiUdaControls = document.getElementById('yagi-uda-controls');
const lengthLabel = document.getElementById('sim-len-label');

function updateUIForAntennaType() {
    const selectedType = antennaTypeSelector.value;

    invertedVControls.style.display = (selectedType === 'inverted-v') ? 'block' : 'none';
    yagiUdaControls.style.display = (selectedType === 'yagi-uda') ? 'block' : 'none';
    
    // Only show ground plane if we are in Wire Sim tab AND monopole is selected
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
anternaTypeSelector.addEventListener('change', updateUIForAntennaType);


// --- MAIN SIMULATION (Wire Antennas) ---
function runSimulation() {
    document.getElementById('loader').style.display = 'block';
    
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
                    solver.add_wire([0, 0, -half_l], [0, 0, half_l], wireRadius, numSegments);
                    antennaGroup.add(createLine([0, -half_l, 0], [0, half_l, 0], antennaMaterial));
                    break;
                }
                case 'monopole': {
                    solver.add_wire([0, 0, -length], [0, 0, length], wireRadius, numSegments * 2);
                    feed_indices = [numSegments]; 
                    antennaGroup.add(createLine([0, 0, 0], [0, length, 0], antennaMaterial));
                    break;
                }
                case 'inverted-v': {
                    const half_l = length / 2;
                    const angle_rad = angle * Math.PI / 180;
                    const p1_end = [ half_l * Math.sin(angle_rad), 0, -half_l * Math.cos(angle_rad) ];
                    const p2_end = [ -half_l * Math.sin(angle_rad), 0, -half_l * Math.cos(angle_rad) ];
                    const origin = [0, 0, 0];
                    
                    const leg1_segs = solver.add_wire(p1_end, origin, wireRadius, Math.floor(numSegments / 2));
                    solver.add_wire(origin, p2_end, wireRadius, Math.floor(numSegments / 2));
                    feed_indices = [leg1_segs -1, leg1_segs];

                    const v_p1 = [p1_end[0], p1_end[2], p1_end[1]];
                    const v_p2 = [p2_end[0], p2_end[2], p2_end[1]];
                    antennaGroup.add(createLine([0,0,0], v_p1, antennaMaterial));
                    antennaGroup.add(createLine([0,0,0], v_p2, antennaMaterial));
                    break;
                }
                case 'yagi-uda': {
                    let totalSegments = 0;
                    const reflector_len = 0.479 * lambda;
                    const reflector_pos = -0.25 * lambda;
                    totalSegments += solver.add_wire([reflector_pos, 0, -reflector_len/2], [reflector_pos, 0, reflector_len/2], wireRadius, numSegments);
                    antennaGroup.add(createLine([reflector_pos, -reflector_len/2, 0], [reflector_pos, reflector_len/2, 0], antennaMaterial));

                    const driven_len = length;
                    const driven_pos = 0;
                    const drivenSegments = solver.add_wire([driven_pos, 0, -driven_len/2], [driven_pos, 0, driven_len/2], wireRadius, numSegments);
                    antennaGroup.add(createLine([driven_pos, -driven_len/2, 0], [driven_pos, driven_len/2, 0], antennaMaterial));
                    
                    feed_indices = [totalSegments + Math.floor(drivenSegments / 2)];
                    totalSegments += drivenSegments;

                    const director_len = 0.44 * lambda;
                    for(let i=1; i <= numDirectors; i++) {
                        const director_pos = 0.25 * lambda * i;
                        solver.add_wire([director_pos, 0, -director_len/2], [director_pos, 0, director_len/2], wireRadius, numSegments);
                        antennaGroup.add(createLine([director_pos, -director_len/2, 0], [director_pos, director_len/2, 0], antennaMaterial));
                    }
                    break;
                }
            }

            solver.solve(feed_indices);
            const perf = solver.compute_performance();
            visualizePattern(perf.gainPattern);

            const Z = perf.inputImpedance;
            const z_str = (isFinite(Z.re)) ? `${Z.re.toFixed(1)} ${Z.im < 0 ? '-' : '+'} j${Math.abs(Z.im).toFixed(1)} Ω` : "N/A";
            const gain_dbi = (perf.maxGain > 0) ? (10 * Math.log10(perf.maxGain)).toFixed(2) : "0.00";
            
            const eirp = power_w * perf.maxGain;
            const power_density = eirp / (4 * Math.PI * dist_m * dist_m);
            const field_strength = (power_density > 0) ? Math.sqrt(power_density * solver.Z0).toPrecision(3) : "0.00";

            // Update HUD
            document.getElementById('sim-results').innerText = 
                `INPUT Z:   ${z_str}\n` +
                `GAIN:      ${gain_dbi} dBi\n` +
                `FIELD:     ${field_strength} V/m @ ${dist_m}m`;

        } catch(e) {
            console.error(e);
            alert("Simulation Failed: " + e.toString());
             document.getElementById('sim-results').innerText = "ERROR";
        } finally {
            document.getElementById('loader').style.display = 'none';
        }
    }, 50);
}

function visualizePattern(data) {
    if(patternMesh) scene.remove(patternMesh);
    if (!data || data.length === 0) return;

    const particleGeo = new THREE.BufferGeometry();
    const particlePos = [];
    
    const thetaSteps = data.length;
    const phiSteps = data[0].length;
    
    for(let t=0; t<thetaSteps; t++) {
        for(let p=0; p<phiSteps; p++) {
            const gain = data[t][p];
            const r = gain * 3; // Scale for viz
            
            const theta = (t / (thetaSteps - 1)) * Math.PI;
            const phi = (p / (phiSteps - 1)) * (2 * Math.PI);
            
            const x = r * Math.sin(theta) * Math.cos(phi);
            const y = r * Math.cos(theta);
            const z = r * Math.sin(theta) * Math.sin(phi);
            
            particlePos.push(x, y, z);
        }
    }
    
    particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(particlePos, 3));
    // Use accent color for particles
    const particleMat = new THREE.PointsMaterial({ color: 0x45a29e, size: 0.05 }); 
    patternMesh = new THREE.Points(particleGeo, particleMat);
    scene.add(patternMesh);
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


// --- CALCULATOR TOOLBOX ---
function maidenheadToLatLon(grid) {
    if (!grid) return null;
    const clean = grid.trim();
    if (clean.length < 4) return null;
    const g = clean.toUpperCase();
    const A = 'A'.charCodeAt(0);
    const lonField = (g.charCodeAt(0) - A) * 20;
    const latField = (g.charCodeAt(1) - A) * 10;
    const lonSquare = parseInt(g[2], 10) * 2;
    const latSquare = parseInt(g[3], 10) * 1;

    if (Number.isNaN(lonSquare) || Number.isNaN(latSquare)) return null;

    let lon = lonField + lonSquare - 180;
    let lat = latField + latSquare - 90;

    if (g.length >= 6) {
        const lonSub = (g.charCodeAt(4) - A) * (2 / 24);
        const latSub = (g.charCodeAt(5) - A) * (1 / 24);
        lon += lonSub + (1 / 24);
        lat += latSub + (1 / 48);
    } else {
        lon += 1;
        lat += 0.5;
    }

    return { lat, lon };
}

function latLonToMaidenhead(lat, lon) {
    if (!isFinite(lat) || !isFinite(lon)) return null;
    let adjLon = lon + 180;
    let adjLat = lat + 90;
    if (adjLon < 0 || adjLon >= 360 || adjLat < 0 || adjLat >= 180) return null;

    const A = 'A'.charCodeAt(0);
    const fieldLon = Math.floor(adjLon / 20);
    const fieldLat = Math.floor(adjLat / 10);
    const squareLon = Math.floor((adjLon % 20) / 2);
    const squareLat = Math.floor((adjLat % 10) / 1);
    const subsquareLon = Math.floor(((adjLon % 2) / 2) * 24);
    const subsquareLat = Math.floor(((adjLat % 1) / 1) * 24);

    return String.fromCharCode(A + fieldLon) +
        String.fromCharCode(A + fieldLat) +
        squareLon.toString() +
        squareLat.toString() +
        String.fromCharCode(A + subsquareLon) +
        String.fromCharCode(A + subsquareLat);
}

function haversineKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = deg => deg * Math.PI / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function parseNumber(value) {
    const n = parseFloat(value);
    return isFinite(n) ? n : null;
}

function parseList(value) {
    if (!value) return [];
    return value.split(/[,\s]+/).map(v => parseFloat(v)).filter(v => isFinite(v));
}

const unitDefs = {
    m: { type: 'length', toBase: v => v, fromBase: v => v },
    ft: { type: 'length', toBase: v => v * 0.3048, fromBase: v => v / 0.3048 },
    km: { type: 'length', toBase: v => v * 1000, fromBase: v => v / 1000 },
    mi: { type: 'length', toBase: v => v * 1609.344, fromBase: v => v / 1609.344 },
    Hz: { type: 'frequency', toBase: v => v, fromBase: v => v },
    kHz: { type: 'frequency', toBase: v => v * 1e3, fromBase: v => v / 1e3 },
    MHz: { type: 'frequency', toBase: v => v * 1e6, fromBase: v => v / 1e6 },
    GHz: { type: 'frequency', toBase: v => v * 1e9, fromBase: v => v / 1e9 },
    W: { type: 'power', toBase: v => v, fromBase: v => v },
    dBm: { type: 'power', toBase: v => Math.pow(10, (v - 30) / 10), fromBase: v => 10 * Math.log10(v) + 30 },
    C: { type: 'temperature', toBase: v => v, fromBase: v => v },
    F: { type: 'temperature', toBase: v => (v - 32) * 5 / 9, fromBase: v => (v * 9 / 5) + 32 }
};

function convertUnits(value, fromUnit, toUnit) {
    const from = unitDefs[fromUnit];
    const to = unitDefs[toUnit];
    if (!from || !to) return { error: 'Unknown unit.' };
    if (from.type !== to.type) return { error: 'Unit types do not match.' };
    const base = from.toBase(value);
    return { value: to.fromBase(base) };
}

const toolCatalog = [
    {
        id: 'coord-calc',
        name: 'Coordinate calculator',
        description: 'Find your latitude and longitude by entering your maidenhead square.',
        fields: [{ id: 'grid', label: 'Maidenhead grid', type: 'text', placeholder: 'FN31pr' }],
        compute: values => {
            const pos = maidenheadToLatLon(values.grid);
            if (!pos) return 'Invalid grid.';
            return `LAT: ${pos.lat.toFixed(5)}\nLON: ${pos.lon.toFixed(5)}`;
        }
    },
    {
        id: 'grid-calc',
        name: 'Grid square calculator',
        description: 'Find your maidenhead square by entering your latitude and longitude.',
        fields: [
            { id: 'lat', label: 'Latitude (deg)', type: 'number', value: 40.0 },
            { id: 'lon', label: 'Longitude (deg)', type: 'number', value: -75.0 }
        ],
        compute: values => {
            const lat = parseNumber(values.lat);
            const lon = parseNumber(values.lon);
            const grid = latLonToMaidenhead(lat, lon);
            return grid ? `GRID: ${grid}` : 'Invalid coordinates.';
        }
    },
    {
        id: 'distance-calc',
        name: 'Distance calculator',
        description: 'Find the distance between two maidenhead squares.',
        fields: [
            { id: 'grid1', label: 'Grid A', type: 'text', placeholder: 'FN31pr' },
            { id: 'grid2', label: 'Grid B', type: 'text', placeholder: 'EM10aa' }
        ],
        compute: values => {
            const p1 = maidenheadToLatLon(values.grid1);
            const p2 = maidenheadToLatLon(values.grid2);
            if (!p1 || !p2) return 'Invalid grid(s).';
            const km = haversineKm(p1.lat, p1.lon, p2.lat, p2.lon);
            const mi = km * 0.621371;
            return `DIST: ${km.toFixed(1)} km\nDIST: ${mi.toFixed(1)} mi`;
        }
    },
    {
        id: 'unit-conv',
        name: 'Unit converter',
        description: 'Convert between units.',
        fields: [
            { id: 'value', label: 'Value', type: 'number', value: 1 },
            {
                id: 'from',
                label: 'From',
                type: 'select',
                options: ['m', 'ft', 'km', 'mi', 'Hz', 'kHz', 'MHz', 'GHz', 'W', 'dBm', 'C', 'F']
            },
            {
                id: 'to',
                label: 'To',
                type: 'select',
                options: ['m', 'ft', 'km', 'mi', 'Hz', 'kHz', 'MHz', 'GHz', 'W', 'dBm', 'C', 'F']
            }
        ],
        compute: values => {
            const value = parseNumber(values.value);
            if (value === null) return 'Invalid value.';
            const result = convertUnits(value, values.from, values.to);
            if (result.error) return result.error;
            return `RESULT: ${result.value.toFixed(6)} ${values.to}`;
        }
    },
    {
        id: 'location',
        name: 'Location',
        description: 'Find your location.',
        fields: [],
        compute: () => ''
    },
    {
        id: 'dipole',
        name: 'Dipole antenna',
        description: 'Calculate the optimal lengths of a dipole antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const totalFt = 468 / f;
            const totalM = totalFt * 0.3048;
            return `TOTAL: ${totalFt.toFixed(2)} ft / ${totalM.toFixed(2)} m\nLEG: ${(totalFt / 2).toFixed(2)} ft / ${(totalM / 2).toFixed(2)} m`;
        }
    },
    {
        id: 'vertical',
        name: 'Vertical antenna',
        description: 'Calculate the optimal lengths of a vertical antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const lenFt = 234 / f;
            const lenM = lenFt * 0.3048;
            return `ELEMENT: ${lenFt.toFixed(2)} ft / ${lenM.toFixed(2)} m`;
        }
    },
    {
        id: 'cubical-quad',
        name: 'Cubical quad antenna',
        description: 'Calculate the optimal lengths of a cubical quad antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const totalFt = 1005 / f;
            const totalM = totalFt * 0.3048;
            return `TOTAL: ${totalFt.toFixed(2)} ft / ${totalM.toFixed(2)} m\nSIDE: ${(totalFt / 4).toFixed(2)} ft / ${(totalM / 4).toFixed(2)} m`;
        }
    },
    {
        id: 'inverted-vee',
        name: 'Inverted vee antenna',
        description: 'Calculate the optimal lengths of an inverted vee antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const totalFt = 468 / f;
            const totalM = totalFt * 0.3048;
            return `TOTAL: ${totalFt.toFixed(2)} ft / ${totalM.toFixed(2)} m\nLEG: ${(totalFt / 2).toFixed(2)} ft / ${(totalM / 2).toFixed(2)} m`;
        }
    },
    {
        id: 'ground-plane',
        name: 'Ground plane antenna',
        description: 'Calculate the optimal lengths of a ground plane antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const lenFt = 234 / f;
            const lenM = lenFt * 0.3048;
            return `ELEMENT: ${lenFt.toFixed(2)} ft / ${lenM.toFixed(2)} m\nRADIAL: ${lenFt.toFixed(2)} ft / ${lenM.toFixed(2)} m`;
        }
    },
    {
        id: 'j-pole',
        name: 'J pole antenna',
        description: 'Calculate the optimal lengths of a J pole antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const shortFt = 234 / f;
            const longFt = 702 / f;
            return `SHORT: ${shortFt.toFixed(2)} ft / ${(shortFt * 0.3048).toFixed(2)} m\nLONG: ${longFt.toFixed(2)} ft / ${(longFt * 0.3048).toFixed(2)} m`;
        }
    },
    {
        id: 'vswr',
        name: 'VSWR',
        description: 'Convert between VSWR, reflection coefficient, return loss and mismatch loss.',
        fields: [
            {
                id: 'input',
                label: 'Input type',
                type: 'select',
                options: ['VSWR', 'Reflection Coefficient', 'Return Loss (dB)', 'Mismatch Loss (dB)']
            },
            { id: 'value', label: 'Value', type: 'number', value: 1.5 }
        ],
        compute: values => {
            const val = parseNumber(values.value);
            if (val === null || val <= 0) return 'Invalid value.';
            let rho = null;
            if (values.input === 'VSWR') {
                if (val <= 1) return 'VSWR must be > 1.';
                rho = (val - 1) / (val + 1);
            } else if (values.input === 'Reflection Coefficient') {
                if (val < 0 || val >= 1) return 'Reflection coefficient must be 0-1.';
                rho = val;
            } else if (values.input === 'Return Loss (dB)') {
                rho = Math.pow(10, -val / 20);
            } else if (values.input === 'Mismatch Loss (dB)') {
                const term = 1 - Math.pow(10, -val / 10);
                rho = term >= 0 ? Math.sqrt(term) : null;
            }
            if (rho === null || !isFinite(rho)) return 'Invalid input.';
            const vswr = (1 + rho) / (1 - rho);
            const returnLoss = -20 * Math.log10(rho);
            const mismatchLoss = -10 * Math.log10(1 - rho * rho);
            return `VSWR: ${vswr.toFixed(3)}\nRHO: ${rho.toFixed(4)}\nRETURN: ${returnLoss.toFixed(2)} dB\nMISMATCH: ${mismatchLoss.toFixed(2)} dB`;
        }
    },
    {
        id: 'yagi-3',
        name: 'Three element Yagi antenna',
        description: 'Calculate the optimal lengths of a three element Yagi antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const lambda = 299792458 / (f * 1e6);
            const refl = 0.495 * lambda;
            const driven = 0.47 * lambda;
            const dir = 0.45 * lambda;
            return `REF: ${refl.toFixed(3)} m / ${(refl / 0.3048).toFixed(2)} ft\nDRV: ${driven.toFixed(3)} m / ${(driven / 0.3048).toFixed(2)} ft\nDIR: ${dir.toFixed(3)} m / ${(dir / 0.3048).toFixed(2)} ft\nSPACING: 0.20 l (R-D), 0.10 l (D-Dir)`;
        }
    },
    {
        id: 'yagi-7',
        name: 'Seven element Yagi antenna',
        description: 'Calculate the optimal lengths of a seven element Yagi antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const lambda = 299792458 / (f * 1e6);
            const factors = [0.50, 0.47, 0.45, 0.445, 0.44, 0.435, 0.43];
            const labels = ['REF', 'DRV', 'D1', 'D2', 'D3', 'D4', 'D5'];
            let lines = [];
            for (let i = 0; i < factors.length; i++) {
                const len = factors[i] * lambda;
                lines.push(`${labels[i]}: ${len.toFixed(3)} m / ${(len / 0.3048).toFixed(2)} ft`);
            }
            lines.push('SPACING: 0.20 l between elements');
            return lines.join('\n');
        }
    },
    {
        id: 'wl-freq',
        name: 'Wavelength frequency converter',
        description: 'Convert between wavelength and frequency.',
        fields: [
            { id: 'mode', label: 'Input type', type: 'select', options: ['Frequency (MHz)', 'Wavelength (m)'] },
            { id: 'value', label: 'Value', type: 'number', value: 145 }
        ],
        compute: values => {
            const val = parseNumber(values.value);
            if (!val || val <= 0) return 'Invalid value.';
            if (values.mode === 'Frequency (MHz)') {
                const lambda = 299792458 / (val * 1e6);
                return `WAVELENGTH: ${lambda.toFixed(3)} m`;
            }
            const freq = 299792458 / val;
            return `FREQ: ${(freq / 1e6).toFixed(3)} MHz`;
        }
    },
    {
        id: 'air-core',
        name: 'Air core inductor',
        description: 'Calculate the inductance or lengths of an air core inductor.',
        fields: [
            { id: 'diam', label: 'Diameter (in)', type: 'number', value: 1.0 },
            { id: 'length', label: 'Length (in)', type: 'number', value: 1.0 },
            { id: 'turns', label: 'Turns', type: 'number', value: 10 }
        ],
        compute: values => {
            const d = parseNumber(values.diam);
            const l = parseNumber(values.length);
            const n = parseNumber(values.turns);
            if (!d || !l || !n) return 'Invalid input.';
            const L = (d * d * n * n) / (18 * d + 40 * l);
            return `L: ${L.toFixed(3)} uH`;
        }
    },
    {
        id: 'lpf',
        name: 'Low pass filter',
        description: 'Calculate the units of an RC or RL LPF circuit.',
        fields: [
            { id: 'type', label: 'Type', type: 'select', options: ['RC', 'RL'] },
            { id: 'fc', label: 'Cutoff (Hz)', type: 'number', value: 1000 },
            { id: 'r', label: 'R (ohms)', type: 'number', value: 50 }
        ],
        compute: values => {
            const fc = parseNumber(values.fc);
            const R = parseNumber(values.r);
            if (!fc || !R) return 'Invalid input.';
            if (values.type === 'RC') {
                const C = 1 / (2 * Math.PI * fc * R);
                return `C: ${(C * 1e6).toFixed(3)} uF`;
            }
            const L = R / (2 * Math.PI * fc);
            return `L: ${(L * 1e6).toFixed(3)} uH`;
        }
    },
    {
        id: 'hpf',
        name: 'High pass filter',
        description: 'Calculate the units of an RC or RL HPF circuit.',
        fields: [
            { id: 'type', label: 'Type', type: 'select', options: ['RC', 'RL'] },
            { id: 'fc', label: 'Cutoff (Hz)', type: 'number', value: 1000 },
            { id: 'r', label: 'R (ohms)', type: 'number', value: 50 }
        ],
        compute: values => {
            const fc = parseNumber(values.fc);
            const R = parseNumber(values.r);
            if (!fc || !R) return 'Invalid input.';
            if (values.type === 'RC') {
                const C = 1 / (2 * Math.PI * fc * R);
                return `C: ${(C * 1e6).toFixed(3)} uF`;
            }
            const L = R / (2 * Math.PI * fc);
            return `L: ${(L * 1e6).toFixed(3)} uH`;
        }
    },
    {
        id: 'ohms-law',
        name: "Ohm's law",
        description: 'Convert between voltage, current, resistance and power by entering two.',
        fields: [
            { id: 'v', label: 'V (volts)', type: 'number' },
            { id: 'i', label: 'I (amps)', type: 'number' },
            { id: 'r', label: 'R (ohms)', type: 'number' },
            { id: 'p', label: 'P (watts)', type: 'number' }
        ],
        compute: values => {
            const V = parseNumber(values.v);
            const I = parseNumber(values.i);
            const R = parseNumber(values.r);
            const P = parseNumber(values.p);

            let v = V, i = I, r = R, p = P;
            if (V !== null && I !== null) {
                r = V / I;
                p = V * I;
            } else if (V !== null && R !== null) {
                i = V / R;
                p = V * V / R;
            } else if (I !== null && R !== null) {
                v = I * R;
                p = I * I * R;
            } else if (P !== null && V !== null) {
                i = P / V;
                r = V * V / P;
            } else if (P !== null && I !== null) {
                v = P / I;
                r = P / (I * I);
            } else if (P !== null && R !== null) {
                v = Math.sqrt(P * R);
                i = Math.sqrt(P / R);
            } else {
                return 'Enter any two values.';
            }
            return `V: ${v.toFixed(3)} V\nI: ${i.toFixed(3)} A\nR: ${r.toFixed(3)} ohm\nP: ${p.toFixed(3)} W`;
        }
    },
    {
        id: 'reactance',
        name: 'Reactance',
        description: 'Calculate the reactance of a capacitor or inductor.',
        fields: [
            { id: 'type', label: 'Type', type: 'select', options: ['Capacitor', 'Inductor'] },
            { id: 'value', label: 'Value', type: 'number', value: 1 },
            { id: 'unit', label: 'Unit', type: 'select', options: ['F', 'uF', 'nF', 'pF', 'H', 'mH', 'uH'] },
            { id: 'freq', label: 'Frequency (Hz)', type: 'number', value: 1000 }
        ],
        compute: values => {
            const val = parseNumber(values.value);
            const f = parseNumber(values.freq);
            if (!val || !f) return 'Invalid input.';
            let multiplier = 1;
            if (values.unit === 'uF') multiplier = 1e-6;
            if (values.unit === 'nF') multiplier = 1e-9;
            if (values.unit === 'pF') multiplier = 1e-12;
            if (values.unit === 'mH') multiplier = 1e-3;
            if (values.unit === 'uH') multiplier = 1e-6;
            const x = values.type === 'Capacitor'
                ? 1 / (2 * Math.PI * f * (val * multiplier))
                : 2 * Math.PI * f * (val * multiplier);
            return `X: ${x.toFixed(3)} ohm`;
        }
    },
    {
        id: 'decibel',
        name: 'Decibel calculator',
        description: 'Convert between decibel values or calculate dB by entering the power or voltage.',
        fields: [
            {
                id: 'mode',
                label: 'Mode',
                type: 'select',
                options: [
                    'Power ratio to dB',
                    'Voltage ratio to dB',
                    'dB to power ratio',
                    'dB to voltage ratio',
                    'W to dBm',
                    'dBm to W'
                ]
            },
            { id: 'value', label: 'Value', type: 'number', value: 1 }
        ],
        compute: values => {
            const v = parseNumber(values.value);
            if (v === null) return 'Invalid value.';
            switch (values.mode) {
                case 'Power ratio to dB':
                    return `dB: ${(10 * Math.log10(v)).toFixed(3)}`;
                case 'Voltage ratio to dB':
                    return `dB: ${(20 * Math.log10(v)).toFixed(3)}`;
                case 'dB to power ratio':
                    return `Ratio: ${Math.pow(10, v / 10).toFixed(6)}`;
                case 'dB to voltage ratio':
                    return `Ratio: ${Math.pow(10, v / 20).toFixed(6)}`;
                case 'W to dBm':
                    return `dBm: ${(10 * Math.log10(v) + 30).toFixed(3)}`;
                case 'dBm to W':
                    return `W: ${Math.pow(10, (v - 30) / 10).toFixed(6)}`;
                default:
                    return 'Invalid mode.';
            }
        }
    },
    {
        id: 'voltage-divider',
        name: 'Voltage divider',
        description: 'Calculate the output voltage or resistance of one resistor.',
        fields: [
            { id: 'vin', label: 'Vin (V)', type: 'number', value: 12 },
            { id: 'r1', label: 'R1 (ohm)', type: 'number', value: 1000 },
            { id: 'r2', label: 'R2 (ohm)', type: 'number', value: 1000 },
            { id: 'vout', label: 'Target Vout (optional)', type: 'number' }
        ],
        compute: values => {
            const vin = parseNumber(values.vin);
            const r1 = parseNumber(values.r1);
            const r2 = parseNumber(values.r2);
            const vout = parseNumber(values.vout);
            if (!vin || !r1) return 'Invalid input.';
            if (vout !== null) {
                if (vout <= 0 || vout >= vin) return 'Target Vout must be between 0 and Vin.';
                const r2calc = (vout * r1) / (vin - vout);
                return `R2: ${r2calc.toFixed(2)} ohm`;
            }
            if (!r2) return 'Enter R2 to calculate Vout.';
            const out = vin * r2 / (r1 + r2);
            return `VOUT: ${out.toFixed(3)} V`;
        }
    },
    {
        id: 'resistor-color',
        name: 'Resistor Color codes',
        description: 'Find the resistance of a resistor by entering the colors of the bands.',
        fields: [
            { id: 'band1', label: 'Band 1', type: 'select', options: ['Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet', 'Gray', 'White'] },
            { id: 'band2', label: 'Band 2', type: 'select', options: ['Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet', 'Gray', 'White'] },
            { id: 'mult', label: 'Multiplier', type: 'select', options: ['Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet', 'Gray', 'White', 'Gold', 'Silver'] },
            { id: 'tol', label: 'Tolerance', type: 'select', options: ['Brown', 'Red', 'Green', 'Blue', 'Violet', 'Gray', 'Gold', 'Silver'] }
        ],
        compute: values => {
            const digits = { Black: 0, Brown: 1, Red: 2, Orange: 3, Yellow: 4, Green: 5, Blue: 6, Violet: 7, Gray: 8, White: 9 };
            const mult = { Black: 1, Brown: 10, Red: 100, Orange: 1e3, Yellow: 1e4, Green: 1e5, Blue: 1e6, Violet: 1e7, Gray: 1e8, White: 1e9, Gold: 0.1, Silver: 0.01 };
            const tol = { Brown: 1, Red: 2, Green: 0.5, Blue: 0.25, Violet: 0.1, Gray: 0.05, Gold: 5, Silver: 10 };
            const value = (digits[values.band1] * 10 + digits[values.band2]) * mult[values.mult];
            const tolerance = tol[values.tol];
            return `R: ${value.toFixed(2)} ohm\nTOL: +/- ${tolerance}%`;
        }
    },
    {
        id: 'res-parallel',
        name: 'Resistors in parallel',
        description: 'Calculate the resistance of resistors in parallel.',
        fields: [{ id: 'values', label: 'Resistors (ohm, comma-separated)', type: 'text', placeholder: '100, 220, 330' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter resistor values.';
            const inv = list.reduce((sum, r) => sum + (1 / r), 0);
            const req = 1 / inv;
            return `REQ: ${req.toFixed(3)} ohm`;
        }
    },
    {
        id: 'res-series',
        name: 'Resistors in series',
        description: 'Calculate the resistance of resistors in series.',
        fields: [{ id: 'values', label: 'Resistors (ohm, comma-separated)', type: 'text', placeholder: '100, 220, 330' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter resistor values.';
            const req = list.reduce((sum, r) => sum + r, 0);
            return `REQ: ${req.toFixed(3)} ohm`;
        }
    },
    {
        id: 'cap-parallel',
        name: 'Capacitors in parallel',
        description: 'Calculate the capacitance of capacitors in parallel.',
        fields: [{ id: 'values', label: 'Capacitors (uF, comma-separated)', type: 'text', placeholder: '0.1, 1, 4.7' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter capacitor values.';
            const ceq = list.reduce((sum, c) => sum + c, 0);
            return `CEQ: ${ceq.toFixed(3)} uF`;
        }
    },
    {
        id: 'cap-series',
        name: 'Capacitors in series',
        description: 'Calculate the capacitance of capacitors in series.',
        fields: [{ id: 'values', label: 'Capacitors (uF, comma-separated)', type: 'text', placeholder: '0.1, 1, 4.7' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter capacitor values.';
            const inv = list.reduce((sum, c) => sum + (1 / c), 0);
            const ceq = 1 / inv;
            return `CEQ: ${ceq.toFixed(3)} uF`;
        }
    },
    {
        id: 'coax',
        name: 'Coaxial cable',
        description: 'Calculate the properties of a coaxial cable.',
        fields: [
            { id: 'din', label: 'Inner diameter (mm)', type: 'number', value: 2 },
            { id: 'dout', label: 'Shield inner diameter (mm)', type: 'number', value: 7 },
            { id: 'er', label: 'Dielectric constant', type: 'number', value: 2.25 }
        ],
        compute: values => {
            const din = parseNumber(values.din);
            const dout = parseNumber(values.dout);
            const er = parseNumber(values.er);
            if (!din || !dout || !er || dout <= din) return 'Invalid input.';
            const z0 = (60 / Math.sqrt(er)) * Math.log(dout / din);
            const vf = 1 / Math.sqrt(er);
            return `Z0: ${z0.toFixed(2)} ohm\nVF: ${vf.toFixed(3)}`;
        }
    },
    {
        id: 'ind-series',
        name: 'Inductors in series',
        description: 'Calculate the inductance of inductors in series.',
        fields: [{ id: 'values', label: 'Inductors (uH, comma-separated)', type: 'text', placeholder: '1, 2.2, 4.7' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter inductor values.';
            const leq = list.reduce((sum, l) => sum + l, 0);
            return `LEQ: ${leq.toFixed(3)} uH`;
        }
    },
    {
        id: 'ind-parallel',
        name: 'Inductors in parallel',
        description: 'Calculate the inductance of inductors in parallel.',
        fields: [{ id: 'values', label: 'Inductors (uH, comma-separated)', type: 'text', placeholder: '1, 2.2, 4.7' }],
        compute: values => {
            const list = parseList(values.values);
            if (!list.length) return 'Enter inductor values.';
            const inv = list.reduce((sum, l) => sum + (1 / l), 0);
            const leq = 1 / inv;
            return `LEQ: ${leq.toFixed(3)} uH`;
        }
    },
    {
        id: 'full-wave-loop',
        name: 'Full wave loop antenna',
        description: 'Calculate the optimal lengths of a full wave loop antenna for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const totalFt = 1005 / f;
            const totalM = totalFt * 0.3048;
            return `CIRC: ${totalFt.toFixed(2)} ft / ${totalM.toFixed(2)} m\nSIDE: ${(totalFt / 4).toFixed(2)} ft / ${(totalM / 4).toFixed(2)} m`;
        }
    },
    {
        id: 'erp-eirp',
        name: 'ERP and EIRP',
        description: 'Calculate and convert ERP and EIRP.',
        fields: [
            { id: 'mode', label: 'Input type', type: 'select', options: ['EIRP (W)', 'ERP (W)', 'EIRP (dBm)', 'ERP (dBm)'] },
            { id: 'value', label: 'Value', type: 'number', value: 10 }
        ],
        compute: values => {
            const v = parseNumber(values.value);
            if (v === null) return 'Invalid value.';
            let eirpW = null;
            let erpW = null;
            if (values.mode === 'EIRP (W)') {
                eirpW = v;
                erpW = v / 1.64;
            } else if (values.mode === 'ERP (W)') {
                erpW = v;
                eirpW = v * 1.64;
            } else if (values.mode === 'EIRP (dBm)') {
                eirpW = Math.pow(10, (v - 30) / 10);
                erpW = eirpW / 1.64;
            } else {
                erpW = Math.pow(10, (v - 30) / 10);
                eirpW = erpW * 1.64;
            }
            const eirpDbm = 10 * Math.log10(eirpW) + 30;
            const erpDbm = 10 * Math.log10(erpW) + 30;
            return `EIRP: ${eirpW.toFixed(3)} W / ${eirpDbm.toFixed(2)} dBm\nERP: ${erpW.toFixed(3)} W / ${erpDbm.toFixed(2)} dBm`;
        }
    },
    {
        id: 'balun-half-wave',
        name: 'Half wave coax balun',
        description: 'Calculate the optimal length of a half wave coax balun for a given frequency.',
        fields: [
            { id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 145 },
            { id: 'vf', label: 'Velocity factor', type: 'number', value: 0.66 }
        ],
        compute: values => {
            const f = parseNumber(values.freq);
            const vf = parseNumber(values.vf);
            if (!f || !vf) return 'Invalid input.';
            const lenFt = (492 / f) * vf;
            const lenM = lenFt * 0.3048;
            return `LENGTH: ${lenFt.toFixed(2)} ft / ${lenM.toFixed(2)} m`;
        }
    },
    {
        id: 'small-loop',
        name: 'Small magnetic loop',
        description: 'Calculate the optimal lengths of a small magnetic loop for a given frequency.',
        fields: [{ id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 7.1 }],
        compute: values => {
            const f = parseNumber(values.freq);
            if (!f) return 'Invalid frequency.';
            const lambda = 299792458 / (f * 1e6);
            const circ = 0.1 * lambda;
            const dia = circ / Math.PI;
            return `CIRC: ${circ.toFixed(3)} m\nDIAM: ${dia.toFixed(3)} m`;
        }
    },
    {
        id: 'narrowband-balun',
        name: 'Narrowband balun',
        description: 'Calculate the inductance and capacitance of a narrowband balun.',
        fields: [
            { id: 'freq', label: 'Frequency (MHz)', type: 'number', value: 14.2 },
            { id: 'z', label: 'Impedance (ohm)', type: 'number', value: 50 }
        ],
        compute: values => {
            const f = parseNumber(values.freq);
            const z = parseNumber(values.z);
            if (!f || !z) return 'Invalid input.';
            const freqHz = f * 1e6;
            const L = z / (2 * Math.PI * freqHz);
            const C = 1 / (2 * Math.PI * freqHz * z);
            return `L: ${(L * 1e6).toFixed(3)} uH\nC: ${(C * 1e12).toFixed(3)} pF`;
        }
    },
    {
        id: 'pi-atten',
        name: 'Pi attenuator',
        description: 'Calculate the values of the resistors by entering the attenuation and impedance.',
        fields: [
            { id: 'att', label: 'Attenuation (dB)', type: 'number', value: 6 },
            { id: 'z', label: 'Impedance (ohm)', type: 'number', value: 50 }
        ],
        compute: values => {
            const att = parseNumber(values.att);
            const z = parseNumber(values.z);
            if (!att || !z) return 'Invalid input.';
            const k = Math.pow(10, att / 20);
            const rSeries = z * (k * k - 1) / (2 * k);
            const rShunt = z * (k + 1) / (k - 1);
            return `RSHUNT: ${rShunt.toFixed(2)} ohm\nRSERIES: ${rSeries.toFixed(2)} ohm`;
        }
    },
    {
        id: 't-atten',
        name: 'T attenuator',
        description: 'Calculate the values of the resistors by entering the attenuation and impedance.',
        fields: [
            { id: 'att', label: 'Attenuation (dB)', type: 'number', value: 6 },
            { id: 'z', label: 'Impedance (ohm)', type: 'number', value: 50 }
        ],
        compute: values => {
            const att = parseNumber(values.att);
            const z = parseNumber(values.z);
            if (!att || !z) return 'Invalid input.';
            const k = Math.pow(10, att / 20);
            const rSeries = z * (k - 1) / (k + 1);
            const rShunt = (2 * z * k) / (k * k - 1);
            return `RSERIES (each): ${rSeries.toFixed(2)} ohm\nRSHUNT: ${rShunt.toFixed(2)} ohm`;
        }
    }
];

const toolSelect = document.getElementById('tool-select');
const toolDesc = document.getElementById('tool-desc');
const toolFields = document.getElementById('tool-fields');
const toolRun = document.getElementById('tool-run');
const toolOutput = document.getElementById('tool-output');

function renderTool(tool) {
    toolDesc.textContent = tool.description || '';
    toolFields.innerHTML = '';
    toolOutput.textContent = '';

    tool.fields.forEach(field => {
        const wrapper = document.createElement('div');
        wrapper.className = 'tool-field';
        const label = document.createElement('label');
        label.textContent = field.label;
        wrapper.appendChild(label);

        let input;
        if (field.type === 'select') {
            input = document.createElement('select');
            field.options.forEach(opt => {
                const option = document.createElement('option');
                option.value = opt;
                option.textContent = opt;
                input.appendChild(option);
            });
        } else {
            input = document.createElement('input');
            input.type = field.type || 'text';
            if (field.placeholder) input.placeholder = field.placeholder;
            if (field.value !== undefined) input.value = field.value;
        }

        input.id = `tool-${tool.id}-${field.id}`;
        wrapper.appendChild(input);
        toolFields.appendChild(wrapper);
    });
}

function collectValues(tool) {
    const values = {};
    tool.fields.forEach(field => {
        const el = document.getElementById(`tool-${tool.id}-${field.id}`);
        values[field.id] = el ? el.value : '';
    });
    return values;
}

toolCatalog.forEach(tool => {
    const opt = document.createElement('option');
    opt.value = tool.id;
    opt.textContent = tool.name;
    toolSelect.appendChild(opt);
});

const toolMap = toolCatalog.reduce((acc, tool) => {
    acc[tool.id] = tool;
    return acc;
}, {});

toolSelect.addEventListener('change', () => {
    renderTool(toolMap[toolSelect.value]);
});

toolRun.addEventListener('click', () => {
    const tool = toolMap[toolSelect.value];
    if (!tool) return;
    if (tool.id === 'location') {
        if (!navigator.geolocation) {
            toolOutput.textContent = 'Geolocation not available.';
            return;
        }
        toolOutput.textContent = 'Locating...';
        navigator.geolocation.getCurrentPosition(
            pos => {
                const lat = pos.coords.latitude.toFixed(6);
                const lon = pos.coords.longitude.toFixed(6);
                const grid = latLonToMaidenhead(parseFloat(lat), parseFloat(lon));
                toolOutput.textContent = `LAT: ${lat}\nLON: ${lon}\nGRID: ${grid || '-'}`;
            },
            err => {
                toolOutput.textContent = `Location error: ${err.message}`;
            }
        );
        return;
    }

    const values = collectValues(tool);
    const result = tool.compute(values);
    toolOutput.textContent = result || '';
});

if (toolCatalog.length > 0) {
    toolSelect.value = toolCatalog[0].id;
    renderTool(toolCatalog[0]);
}

// --- APERTURE MODELER ---
function runApertureModel() {
    document.getElementById('loader').style.display = 'block';

    setTimeout(() => {
        try {
            while(antennaGroup.children.length > 0) antennaGroup.remove(antennaGroup.children[0]);
            if(patternMesh) scene.remove(patternMesh);
            groundPlane.visible = false;
            document.getElementById('sim-results').innerText = "NO DATA"; // Reset wire HUD

            const diam = parseFloat(document.getElementById('aperture-diam').value);
            const eff = parseFloat(document.getElementById('aperture-eff').value) / 100;
            // Assuming freq comes from the Aperture tab or shared? 
            // In new UI, controls are separate. Let's use the wire sim freq for consistency or add one?
            // Re-using the main Wire Sim frequency input if it exists in DOM, but it's in a hidden tab.
            // Let's grab it anyway as it's a global config in this context.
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
    
    const thetaSteps = 60;
    const phiSteps = 90;
    
    for(let t=0; t<thetaSteps; t++) {
        for(let p=0; p<phiSteps; p++) {
            const theta = (t / (thetaSteps - 1)) * Math.PI;
            const phi = (p / (phiSteps - 1)) * (2 * Math.PI);
            
            const gain = Math.exp(-0.5 * Math.pow(theta / sigma, 2));
            const r = gain * 5;
            
            const x = r * Math.cos(theta);
            const y = r * Math.sin(theta) * Math.cos(phi);
            const z = r * Math.sin(theta) * Math.sin(phi);
            
            particlePos.push(x, y, z);
        }
    }
    
    particleGeo.setAttribute('position', new THREE.Float32BufferAttribute(particlePos, 3));
    const particleMat = new THREE.PointsMaterial({ color: 0x45a29e, size: 0.05 });
    patternMesh = new THREE.Points(particleGeo, particleMat);
    
    scene.add(patternMesh);
}

// Initial UI Setup
switchTab('wire');
updateUIForAntennaType();
