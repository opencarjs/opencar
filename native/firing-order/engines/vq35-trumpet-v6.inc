add("VQ35 Trumpet V6", "3.5 L V6, test pipes, Y-pipe, straight-piped", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startFlare = 1.2; s.startOpen = 1; s.startLoud = 3; s.caseLevel = 0.25;
    // 60-degree V6, even-firing alternating banks; slightly uneven cast manifold runners
    s.cyl = layout(even(6), {0, 1}, {0.52, 0.56, 0.60, 0.54, 0.58, 0.62});
    s.litres = 3.5; s.boreStroke = 1.17; s.compression = 10.3; s.idle = 750; s.redline = 7100; s.inertia = 0.16;
    s.evo = 120; s.evc = 382; s.ivo = 340; s.ivc = 598; s.burnVar = 0.055;
    s.headerDia = 0.044;
    // Test pipes -> long unresonated single midpipe -> hollow megaphone tip
    s.exhaust = {{0.85, 0.060, 11000, 0.985}, {1.65, 0.076, 12000, 0.99}, {0.35, 0.105, 11000, 0.985}};
    s.crossAfter = 0; s.crossMix = 0.85;       // Y-pipe merge gives it the signature brassy honk
    s.steep = 1.45; s.exNoise = 1.3; s.crackle = 0.85;
    s.inLevel = 0.45;
    s.mass = 1520; s.vmax = 250; s.gears = 6; s.shiftTime = 0.20;
    s.grip = 0.72;                             // RWD, rear tires already cooked
});
