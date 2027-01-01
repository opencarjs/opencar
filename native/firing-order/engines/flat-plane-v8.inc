add("Flat-plane V8", "4.5 L exotic, 9000 rpm scream", [](EngineSpec& s) {
    s.reductionStart = true; s.startFast = 350; s.startFlare = 1.3; s.startBypass = 0.5; s.startLoud = 2.8;
    s.cyl = layout(even(8), {0, 1}, {0.620, 0.624, 0.628, 0.618, 0.622, 0.630, 0.625, 0.619});
    s.litres = 4.5; s.boreStroke = 1.16; s.compression = 12.3; s.idle = 950; s.redline = 9000; s.inertia = 0.17;
    s.breath = 1.2; s.evo = 122; s.evc = 380; s.ivo = 340; s.ivc = 600;
    s.headerDia = 0.044;
    s.exhaust = {{0.85, 0.064, 11000, 0.98}, {0.30, 0.115, 5500, 0.95}, {0.45, 0.058, 11000, 0.98}};
    s.crossAfter = 0; s.crossMix = 0.25; s.steep = 1.15; s.crackle = 0.45;
    s.runnerLen = 0.24; s.inLevel = 0.42; s.mass = 1450; s.vmax = 325; s.gears = 7; s.shiftTime = 0.08;
    s.grip = 0.95; s.pedalTime = 0.16;
});
