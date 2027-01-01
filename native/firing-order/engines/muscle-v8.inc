add("Muscle V8", "6.2 L cross-plane, X-pipe, street mufflers", [](EngineSpec& s) {
    s.reductionStart = true; s.startFast = 350; s.startFlare = 1.8; s.startBypass = 1; s.bypassRev = 0.4; s.bypassHold = 1.6; s.bypassClose = 1.5;
    // Firing order 1-8-4-3-6-5-7-2: each bank fires unevenly, and that is the burble.
    s.cyl = layout(even(8), {0, 1, 1, 0, 1, 0, 0, 1}, {0.62, 0.78, 0.55, 0.85, 0.70, 0.60, 0.90, 0.66});
    s.litres = 6.2; s.boreStroke = 1.12; s.idle = 680; s.redline = 6600; s.inertia = 0.38;
    s.evo = 118; s.evc = 384; s.ivo = 338; s.ivc = 598; s.burnVar = 0.05;
    s.headerDia = 0.046;
    s.exhaust = {{1.3, 0.070, 8000, 0.97}, {0.9, 0.068, 7000, 0.97}, {0.50, 0.150, 2600, 0.93}, {0.75, 0.066, 7000, 0.97}};
    s.crossAfter = 0; s.crossMix = 0.45; s.crackle = 0.35; s.steep = 0.9;
    s.mass = 1700; s.vmax = 285; s.gears = 6; s.inLevel = 0.30;
    s.grip = 0.80;
});
