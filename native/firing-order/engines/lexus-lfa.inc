add("Lexus LFA", "4.8 L V10, 9000 rpm, one shared titanium muffler", [](EngineSpec& s) {
    s.reductionStart = true; s.startOpen = 1; s.startFast = 350; s.startBypass = 0.12; s.startFlare = 1.1; s.startLoud = 2.8;
    // Even-firing 72 degree V10: the banks take turns, and equal-length headers keep the pulses level.
    s.cyl = layout(even(10), {0, 1}, {0.55});
    s.litres = 4.805; s.boreStroke = 88.0 / 79; s.compression = 12;
    s.idle = 900; s.redline = 9000; s.inertia = 0.21;
    s.breath = 1.51; s.evo = 121; s.evc = 380; s.ivo = 344; s.ivc = 587; s.friction = 0.7; s.burnDur = 54; s.burnVar = 0.02;
    s.headerDia = 0.047;
    s.exhaust = {{0.53, 0.064, 13000, 0.98}, {0.29, 0.090, 7000, 0.95}, {0.42, 0.066, 13000, 0.98}};
    s.crossAfter = 0; s.crossMix = 0.9; s.steep = 1.4; s.deep = 0.55; s.exNoise = 0.55; s.crackle = 0.35; s.catalyst = 0.2;
    s.runnerLen = 0.36; s.plenum = 9; s.ductLen = 0.43; s.inLevel = 0.45; s.mechLevel = 0.16; s.gearWhine = 0.1;
    s.block = {{1100, 2400, 4400}};
    s.mass = 1580; s.vmax = 325; s.gears = 6; s.spread = 4.0; s.shiftTime = 0.20;
    s.grip = 1.05; s.pedalTime = 0.10;
});
