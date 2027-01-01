add("Supercharged V8", "6.6 L drag car, open headers, Roots blower", [](EngineSpec& s) {
    s.reductionStart = true; s.startFlare = 1.0;
    s.cyl = layout(even(8), {0, 1, 1, 0, 1, 0, 0, 1}, {0.75, 0.80, 0.70, 0.85, 0.78, 0.72, 0.88, 0.76});
    s.litres = 6.6; s.boreStroke = 1.15; s.compression = 8.8; s.idle = 950; s.redline = 7200; s.inertia = 0.42;
    s.evo = 108; s.evc = 392; s.ivo = 328; s.ivc = 604; s.burnVar = 0.09;
    s.headerDia = 0.052;
    s.exhaust = {{0.45, 0.089, 12000, 0.99}, {0.35, 0.089, 12000, 0.99}};
    s.steep = 1.25; s.exNoise = 1.3; s.crackle = 0.55; s.bare = 1;
    s.blown = Blown::Roots; s.boostBar = 0.8; s.inLevel = 0.5; s.whistle = 1.3;
    s.mass = 1450; s.vmax = 300; s.gears = 4; s.spread = 2.9; s.shiftTime = 0.16;
    s.grip = 1.30;                             // drag slicks
});
