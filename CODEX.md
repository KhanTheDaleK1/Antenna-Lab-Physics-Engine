# ENGINEERING STANDARDS & MATHEMATICAL IMPLEMENTATION

## 1. Coding Standards
* **Variable Naming:** Variables must match their mathematical counterparts.
    * `k` : Wavenumber (k)
    * `omega` : Angular frequency (omega)
    * `mu0`, `eps0` : Permeability/Permittivity of free space.
    * `Z_matrix` : Impedance Matrix [Z].
* **Comments:** Every major loop must cite the equation being solved.
    * Bad: `// Calculate distance`
    * Good: `// Green's Function kernel: exp(-j*k*R)/R`
* **Magic Numbers:** Forbidden. pi is `Math.PI`. c is `299792458`.

## 2. Implementation Reference

### Wire Geometry Registration
**FATAL ERROR PREVENTION:** All wire segments must be added to the solver, not just the scene graph.
```javascript
// Pattern for Multi-Element Antennas
solver.add_wire(start_pos, end_pos, radius, segments); // Driven
solver.add_wire(reflector_start, reflector_end, radius, segments); // Parasitic 1
solver.add_wire(director_start, director_end, radius, segments); // Parasitic 2
```

### Impedance Matrix Fill (MoMSolver Class)

The interaction between segment m (observation) and n (source):

```javascript
// Derived from Pocklington Eq.
const dist = vector_distance(segments[m], segments[n]);

// NON-DIAGONAL TERMS (m != n)
// Correct Phase: -j * k * R (Outgoing wave)
const phase_term = complex_exp(complex(0, -k * dist));
const kernel = complex_div(phase_term, dist);
Z_mn = complex_mult(constants, kernel);

// DIAGONAL TERMS (m == n)
// Exact Singularity Extraction
const shape_factor = 2 * Math.log(segment_length / radius); // Dimensionless!
Z_nn = complex_mult(constants, shape_factor);
```

### Far-Field Integration

Do not use approximations. Sum the phasors:

```javascript
let E_theta = complex(0, 0);
for (let i = 0; i < N; i++) {
    // Array Factor Phase Delay
    const spatial_phase = k * (x[i]*sin(th)*cos(ph) + y[i]*sin(th)*sin(ph) + z[i]*cos(th));
    const array_factor = complex_exp(complex(0, spatial_phase));

    // Pattern Multiplication
    E_theta = complex_add(E_theta, complex_mult(currents[i], array_factor));
}
```

## 3. Debugging Physics

If Real(Input Impedance) < 0:

1. Check k sign in Z_mn calculation.
2. Check time dependence convention (e^{j*omega*t} vs e^{-j*omega*t}).

If Gain == 0 dBi (Isotropic):

1. Check if parasitic elements are actually in the matrix.
2. Verify segments array length > 1.
