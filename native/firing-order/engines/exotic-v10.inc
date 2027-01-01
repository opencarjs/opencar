add("Exotic V10", "5.2 L, even-firing, two five-cylinder banks", [](EngineSpec& s) {
    s.reductionStart = true; s.startFast = 350; s.startFlare = 1.4; s.startBypass = 0.5; s.startLoud = 2.8;
    s.cyl = layout(even(10), {0, 1}, {0.600, 0.606, 0.612, 0.597, 0.609, 0.603, 0.598, 0.614, 0.607, 0.601});
    s.litres = 5.2; s.boreStroke = 0.91; s.compression = 12.5; s.idle = 900; s.redline = 8700; s.inertia = 0.19;
    s.breath = 1.2; s.evo = 122; s.evc = 380; s.ivo = 342; s.ivc = 600;
    s.headerDia = 0.042;
    s.exhaust = {{1.0, 0.066, 10000, 0.98}, {0.35, 0.125, 4500, 0.94}, {0.5, 0.060, 10000, 0.98}};
    s.crossAfter = 0; s.crossMix = 0.35; s.steep = 1.1; s.crackle = 0.6;
    s.inLevel = 0.42; s.mass = 1500; s.vmax = 325; s.gears = 7; s.shiftTime = 0.08;
    s.grip = 1.15; s.pedalTime = 0.16;           // all-wheel drive
});
