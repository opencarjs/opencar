add("Porsche 911 GT3 RS", "4.0 L flat-six, 9000 rpm, 992 with PDK", [](EngineSpec& s) {
    s.reductionStart = true; s.startOpen = 1; s.startFast = 400; s.startFlare = 1.1; s.startBypass = 0.35; s.startLoud = 2.8;
    // 1-6-2-4-3-5: the two banks take turns every 120 degrees.
    s.cyl = layout(even(6), {0, 1}, {0.69});
    s.litres = 3.996; s.boreStroke = 102 / 81.5; s.compression = 13.3;
    s.idle = 900; s.redline = 9000; s.inertia = 0.13;
    s.breath = 1.6; s.evo = 116; s.evc = 385; s.ivo = 345; s.ivc = 592; s.friction = 0.65; s.burnDur = 54; s.burnVar = 0.03;
    s.headerDia = 0.048;
    s.exhaust = {{0.56, 0.066, 7000, 0.98}, {0.167, 0.088, 3200, 0.96}, {1.244, 0.068, 7000, 0.98}};
    s.crossAfter = 1; s.crossMix = 1; s.steep = 0.35; s.deep = 0.1; s.exNoise = 0.35; s.crackle = 0.25; s.catalyst = 0.3;
    s.runnerLen = 0.33; s.plenum = 6; s.ductLen = 0.53; s.inLevel = 0.65; s.mechLevel = 0.19; s.gearWhine = 0.2;
    s.block = {{1100, 2500, 4500}};
    s.mass = 1450; s.vmax = 320; s.gears = 7; s.spread = 4.46; s.shiftTime = 0.06;
    s.grip = 1.25; s.pedalTime = 0.10;
});
