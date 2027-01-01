add("Nissan 350Z", "3.5 L VQ35HR V6, dual exhaust, pops on lift-off", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startOpen = 1; s.startFlare = 0.9; s.caseLevel = 0.25;
    s.cyl = layout(even(6), {0, 1}, {0.55});
    s.litres = 3.498; s.boreStroke = 95.5 / 81.4; s.compression = 10.6;
    s.idle = 750; s.redline = 7500; s.inertia = 0.38;
    s.breath = 1.15; s.evo = 122; s.evc = 380; s.ivo = 342; s.ivc = 598;
    s.headerDia = 0.044;
    s.exhaust = {{1.10, 0.064, 12000, 0.98}, {1.12, 0.076, 11000, 0.98}, {0.23, 0.110, 9500, 0.97}};
    s.crossAfter = 0; s.crossMix = 0.47; s.steep = 1.24; s.deep = 0.75; s.crackle = 1;
    s.runnerLen = 0.26; s.inLevel = 0.38;
    s.mass = 1520; s.vmax = 250; s.shiftTime = 0.20; s.grip = 0.8;
});
