add("2 AM Fart Can Civic", "1.6 L SOHC, cat-delete, eBay 4-inch coffee can", [](EngineSpec& s) {
    s.reductionStart = true; s.startHiss = 0.15; s.hissBack = 5; s.startFlare = 0.8; s.startOpen = 0.8;
    s.caseLevel = 0.15; s.starterDecay = 20; s.startLoud = 1.7;
    // Classic 1.6 L undersquare economy four with a cheap uneven manifold
    s.cyl = layout(even(4), {0}, {0.45, 0.52, 0.48, 0.55});
    s.litres = 1.6; s.boreStroke = 0.83; s.compression = 9.6; s.idle = 760; s.redline = 7200; s.inertia = 0.085;
    s.evo = 122; s.evc = 380; s.ivo = 342; s.ivc = 598; s.burnVar = 0.06;
    s.headerDia = 0.038;
    // Long straight midpipe (no resonator) -> hollow tin-can muffler -> 4-inch megaphone tip
    s.exhaust = {{2.2, 0.058, 12000, 0.985}, {0.42, 0.135, 9500, 0.98}, {0.18, 0.102, 14000, 0.99}};
    s.steep = 1.45; s.exNoise = 1.35; s.crackle = 0.75;
    s.inLevel = 0.55;                          // AutoZone cone filter sucking hot engine-bay air
    s.mass = 1080; s.vmax = 195; s.gears = 5; s.spread = 3.5; s.shiftTime = 0.25;
    s.grip = 0.60;                             // FWD on bald all-seasons
});
