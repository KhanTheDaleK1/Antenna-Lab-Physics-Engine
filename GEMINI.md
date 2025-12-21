# PROJECT antenna_math: Computational Electromagnetics Engine

## 1. Mission Directive
To implement a rigorous, browser-based electromagnetic simulation engine capable of solving Maxwell's Equations in the frequency domain. This project rejects approximation where exact forms exist. We prioritize physical fidelity over visual aesthetics.

## 2. Mathematical Kernels
All contributions must adhere to the following formulations.

### A. The Method of Moments (Wire Solver)
We solve Pocklington's Integral Equation for the current $I(z')$:
$$\int_{-L/2}^{L/2} I(z') \left( \frac{\partial^2}{\partial z^2} + k^2 \right) \frac{e^{-jkR}}{4\pi R} \, dz' = -j\omega\epsilon E_z^{inc}$$
* **Time-Harmonic Convention:** $e^{j\omega t}$
* **Green's Function Phase:** $e^{-jkR}$ (Outgoing waves). Deviation results in negative resistance violations.
* **Singularity Handling:** The self-term $Z_{nn}$ requires the exact thin-wire kernel approximation: $2 \ln(\Delta/a)$.

### B. Array Factor Theory
For $N$ elements with complex weights $w_n$:
$$AF(\theta, \phi) = \sum_{n=1}^N w_n e^{j k \mathbf{r}_n \cdot \hat{\mathbf{r}}}$$
* **Coordinate System:** Spherical $(r, \theta, \phi)$ where $\theta$ is elevation from z-axis.

## 3. System Architecture
* **Frontend:** Vanilla JS / Three.js (Visualization only).
* **Backend/Solver:** Client-side JavaScript (Migrating to WebAssembly/C++ for $N > 1000$ segments).
* **State Management:** State must flow strictly: `Configuration -> Geometry Generation -> Solver -> Visualization`.

## 4. Operational Constraints
* **Units:** SI Units (Meters, Hertz, Ohms) exclusively. No Imperial units allowed.
* **Precision:** Float64 (double precision) required for impedance matrix inversion.
* **Error Handling:** NaN in impedance matrices is a critical failure. Simulation must abort immediately.

## 5. Current Critical Failures (To Be Fixed)
* **Topology:** Parasitic elements (Yagi-Uda directors) are not registered in the solver matrix.
* **Energy:** Phase sign error causing Re(Z_in) < 0.
* **Scaling:** Logarithmic argument log(1/a) is dimensionally inconsistent.
