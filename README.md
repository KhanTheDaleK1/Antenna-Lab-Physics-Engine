# Antenna Lab Physics Engine

A high-fidelity, browser-based electromagnetic simulation engine designed to solve Maxwell's Equations in the frequency domain for antenna analysis.

## Features
- **Antenna Modeling:** Support for various wire-based structures, including:
  - Dipole
  - Monopole
  - Inverted V
  - Yagi-Uda
- **Advanced Modeling:** Aperture modeling (e.g., Parabolic Dish).
- **Analysis Tools:**
  - Coax loss calculation.
  - Frequency bandwidth sweeps.
- **Physics Engine:** Dedicated numerical engine for solving induced currents in parasitic elements.

## Technologies
- **Core:** JavaScript (ES6+)
- **Visualization:** Three.js
- **Numerical Computation:** Math.js (utilizing `decimal.js` for high precision)
- **Testing:** Headless Node.js-based simulation testing.

## Technical Standards
- **Units:** SI Units (meters, hertz, amperes, etc.)
- **Precision:** Float64 / arbitrary precision via math libraries.

## Development & Testing
First, install dependencies:

```bash
npm install
```

To run the project's physics simulation tests, use:

```bash
npm test
```

## License
MIT
