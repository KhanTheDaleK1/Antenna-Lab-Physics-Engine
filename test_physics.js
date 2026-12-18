const math = require('mathjs');

// Mocking THREE to avoid errors in tests
global.THREE = {
    Vector3: class {
        constructor(x, y, z) { this.x = x || 0; this.y = y || 0; this.z = z || 0; }
        distanceTo(v) { return Math.sqrt((this.x - v.x)**2 + (this.y - v.y)**2 + (this.z - v.z)**2); }
        addVectors(v1, v2) { return new THREE.Vector3(v1.x + v2.x, v1.y + v2.y, v1.z + v2.z); }
        multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
        toArray() { return [this.x, this.y, this.z]; }
        copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; }
        set(x, y, z) { this.x = x; this.y = y; this.z = z; }
    },
    PerspectiveCamera: class {
        constructor() { this.position = new THREE.Vector3(); }
        lookAt() {}
        updateProjectionMatrix() {}
    },
    Scene: class { constructor() { this.background = {}; } add() {} remove() {} },
    WebGLRenderer: class { constructor() { this.domElement = {}; } setSize() {} render() {} },
    OrbitControls: class { constructor() {} update() {} },
    GridHelper: class {},
    AmbientLight: class {},
    DirectionalLight: class { constructor() { this.position = new THREE.Vector3(); } },
    MeshLambertMaterial: class {},
    MeshBasicMaterial: class {},
    Mesh: class { constructor() { this.position = new THREE.Vector3(); this.rotation = {x:0, y:0, z:0}; } rotateX() {} lookAt() {} },
    PlaneGeometry: class {},
    CylinderGeometry: class {},
    DoubleSide: 0,
    Group: class { constructor() { this.children = []; } add() {} remove() {} },
    Color: class {},
    Points: class {},
    PointsMaterial: class {},
    Float32BufferAttribute: class {},
    BufferGeometry: class {}
};

const { MoMSolver } = require('./physics_solver.js');

function testPhysicsFixes() {
    console.log("Running physics tests...");

    // Test 1: Simulation runs
    const solver = new MoMSolver(100); // 100MHz
    solver.add_wire([0, 0, 0], [0, 1, 0], 0.002, 10);
    solver.solve([5]);
    console.log("Test 1: PASSED - Simulation runs.");

    // Test 2: Parasitic elements
    const yagi = new MoMSolver(100);
    yagi.add_wire([-0.5, -0.5, 0], [-0.5, 0.5, 0], 0.002, 10); // Reflector
    yagi.add_wire([0, -0.5, 0], [0, 0.5, 0], 0.002, 10);     // Driven
    yagi.add_wire([0.5, -0.5, 0], [0.5, 0.5, 0], 0.002, 10);  // Director
    
    yagi.solve([15]); // 15 is center of driven
    
    console.log("Current in parasitic element:", yagi.currents[25]);
    if (math.abs(yagi.currents[25]) > 0) {
        console.log("Test 2: PASSED - Current induced in parasitic element.");
    } else {
        console.log("Test 2: FAILED - No current induced in parasitic element.");
    }
}

testPhysicsFixes();
