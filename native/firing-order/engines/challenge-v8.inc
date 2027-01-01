add("Challenge V8", "3.6 L flat-plane V8, straight pipes with an X-pipe", [](EngineSpec& s) {
    s.reductionStart = true; s.startOpen = 1; s.startFlare = 0.9;
    // 1-8-3-6-4-5-2-7, alternating banks every 90 degrees.
    s.cyl = layout(even(8), {0, 1}, {0.56});
    s.litres = 3.586; s.boreStroke = 85.0 / 79; s.compression = 11;
    s.idle = 1050; s.redline = 8500; s.inertia = 0.12;
    s.breath = 1.25; s.evo = 120; s.evc = 382; s.ivo = 338; s.ivc = 602;
    s.exhaust = {{0.84, 0.060, 13000, 0.99}, {0.46, 0.060, 13000, 0.99}};
    s.crossAfter = 0; s.crossMix = 0.48; s.steep = 1.28; s.crackle = 0.65;
    s.runnerLen = 0.22; s.inLevel = 0.38;
    s.mass = 1170; s.vmax = 295; s.spread = 4.0; s.shiftTime = 0.15;
    s.grip = 1.1; s.pedalTime = 0.13;
});
