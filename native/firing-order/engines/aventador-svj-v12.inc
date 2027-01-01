add("Aventador SVJ V12", "6.5 L, Gintani-style exhaust, 8700 rpm", [](EngineSpec& s) {
    s.reductionStart = true; s.startOpen = 1; s.startFast = 350; s.startFlare = 1.4;
    s.startBypass = 0.55; s.startLoud = 1.7;
    s.cyl = layout(even(12), {0, 1}, {0.40});
    s.litres = 6.498; s.boreStroke = 95.0 / 76.4; s.compression = 11.8;
    s.idle = 900; s.redline = 8700; s.inertia = 0.18;
    s.breath = 1.5; s.ivo = 352; s.friction = 0.72; s.burnDur = 56;
    s.headerDia = 0.045;
    s.exhaust = {{0.66, 0.070, 14000, 0.99}, {0.24, 0.076, 14000, 0.99}};
    s.crossAfter = 0; s.crossMix = 0.45; s.steep = 1.3; s.topRasp = 0.45;
    s.deep = 1.3; s.bare = 0.65; s.crackle = 0.72;
    s.runnerLen = 0.25; s.plenum = 6; s.inLevel = 0.38;
    s.mass = 1525; s.vmax = 362; s.gears = 7; s.spread = 4.63; s.shiftTime = 0.08;
    s.grip = 1.15; s.pedalTime = 0.10;
});
