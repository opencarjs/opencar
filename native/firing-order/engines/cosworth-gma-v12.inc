add("Cosworth GMA V12", "4.0 L, 12,100 rpm, the Gordon Murray T.50", [](EngineSpec& s) {
    s.reductionStart = true; s.startFast = 350; s.startFlare = 1.2; s.startBypass = 0.15; s.startLoud = 3.2;
    // Real bore, stroke and compression. Valve timing and pipes are tuned to pull all the way to the limiter.
    s.cyl = layout(even(12), {0, 1}, {0.433, 0.436, 0.439, 0.431, 0.435, 0.438, 0.432, 0.437, 0.434, 0.440, 0.433, 0.436});
    s.litres = 3.994; s.boreStroke = 1.277; s.compression = 14; s.idle = 1050; s.redline = 12100; s.inertia = 0.105;
    s.breath = 1.55; s.evo = 127; s.evc = 374; s.ivo = 356; s.ivc = 590; s.friction = 0.65; s.burnDur = 56; s.burnVar = 0.02;
    s.headerDia = 0.045;
    s.exhaust = {{0.39, 0.068, 13000, 0.98}, {0.30, 0.110, 6500, 0.96}, {0.35, 0.060, 13000, 0.98}};
    s.steep = 1.12; s.catalyst = 1;
    s.runnerLen = 0.26; s.plenum = 7; s.ductLen = 0.45; s.inLevel = 0.55; s.mechLevel = 0.16; s.gearWhine = 0.25;
    s.block = {{1100, 2400, 4400}};
    s.mass = 997; s.vmax = 364; s.gears = 6; s.spread = 3.9; s.shiftTime = 0.16;
    s.grip = 1.10; s.pedalTime = 0.10;
});
