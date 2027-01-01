add("Twin-rotor Rotary", "1.3 L peripheral port, brapping idle", [](EngineSpec& s) {
    s.reductionStart = true; s.startFlare = 0.5; s.startOpen = 1; s.coldTurns = 0.6;
    s.kind = Kind::Rotary;
    // Two rotors, three faces each. All faces of a rotor share one exhaust port.
    for (int r = 0; r < 2; ++r) for (int f = 0; f < 3; ++f)
        s.cyl.push_back({r * 180.0 + f * 360.0, 0, r ? 0.62 : 0.56, r});
    std::sort(s.cyl.begin(), s.cyl.end(), [](const CylSpec& a, const CylSpec& b) { return a.header < b.header; });
    s.litres = 1.3; s.compression = 9.4; s.idle = 1150; s.redline = 9200; s.inertia = 0.082; s.breath = 1.1;
    s.evo = 112; s.evc = 380; s.ivo = 338; s.ivc = 592; s.burnVar = 0.08; s.burnDur = 66;
    s.headerDia = 0.050;
    s.exhaust = {{1.7, 0.070, 11000, 0.98}, {0.35, 0.120, 6000, 0.95}, {0.35, 0.070, 11000, 0.98}};
    s.steep = 1.4; s.crackle = 0.8; s.exNoise = 1.2; s.inLevel = 0.45; s.mechLevel = 0.08;
    s.mass = 1200; s.vmax = 260; s.gears = 5; s.spread = 3.6;
    s.grip = 0.85; s.pedalTime = 0.16;
});
