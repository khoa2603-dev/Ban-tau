(function (global) {
  "use strict";

  const CELL_PX = 20;

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  function rect(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function outlineFromAlpha(ctx, w, h, outlineColor = "#0b1322") {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const isSolid = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return d[(y * w + x) * 4 + 3] > 20;
    };
    const toPaint = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (isSolid(x, y)) continue;
        if (isSolid(x - 1, y) || isSolid(x + 1, y) || isSolid(x, y - 1) || isSolid(x, y + 1)) {
          toPaint.push([x, y]);
        }
      }
    }
    ctx.fillStyle = outlineColor;
    for (const [x, y] of toPaint) {
      ctx.fillRect(x, y, 1, 1);
    }
  }

  function hash2d(x, y, seed = 1) {
    let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function buildOceanTile(variantSeed) {
    const c = makeCanvas(CELL_PX, CELL_PX);
    const ctx = c.getContext("2d");

    rect(ctx, 0, 0, CELL_PX, CELL_PX, "#104574");

    for (let y = 0; y < CELL_PX; y++) {
      for (let x = 0; x < CELL_PX; x++) {
        const n = hash2d(Math.floor(x / 2), Math.floor(y / 2), variantSeed);
        const fine = hash2d(x, y, variantSeed + 17);
        if (n < 0.24) {
          rect(ctx, x, y, 1, 1, "#0c3861");
        } else if (n > 0.78) {
          rect(ctx, x, y, 1, 1, "#15548a");
        } else if (fine > 0.92) {
          rect(ctx, x, y, 1, 1, "#1a619c");
        }
      }
    }

    if (variantSeed % 3 === 0) {
      const wy = 4 + (variantSeed % 9);
      const wx = 3 + ((variantSeed * 3) % 7);
      rect(ctx, wx, wy, 5, 1, "#3f8ec4");
      rect(ctx, wx + 1, wy - 1, 2, 1, "#72bbe8");
    }
    if (variantSeed % 5 === 1) {
      const wy = 12 + (variantSeed % 4);
      const wx = 9 + (variantSeed % 5);
      rect(ctx, wx, wy, 4, 1, "#2c74a8");
    }

    return c;
  }

  function buildShipSprite(key, length, teamIndex, isSunk = false) {
    const w = length * CELL_PX;
    const h = CELL_PX;
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d");

    const teamTrims = { 1: "#f43f5e", 2: "#38bdf8", 3: "#fbbf24", 4: "#c084fc" };
    const teamDarks = { 1: "#9f1239", 2: "#0369a1", 3: "#b45309", 4: "#7e22ce" };
    const teamTrim = isSunk ? "#ea580c" : teamTrims[teamIndex] || "#38bdf8";
    const teamDark = isSunk ? "#7c2d12" : teamDarks[teamIndex] || "#0369a1";

    if (key === "carrier") {
      // 5-cell Aircraft Carrier (100x20): angled flight deck, yellow catapults, island tower, 4 parked fighter jets
      const bowX = w - 4;
      for (let y = 3; y <= 16; y++) {
        const rowLeft = y === 3 || y === 16 ? 4 : 3;
        let rowRight = bowX;
        if (y <= 5) rowRight = bowX - (6 - y) * 2;
        if (y >= 14) rowRight = bowX - (y - 13) * 3;
        rect(ctx, rowLeft, y, rowRight - rowLeft, 1, "#3c4856");
      }
      rect(ctx, 4, 4, w - 12, 1, "#64748b");
      rect(ctx, 4, 15, w - 16, 1, "#27303c");

      for (let y = 5; y <= 14; y++) {
        const right = y <= 7 ? w - 8 : y >= 13 ? w - 14 : w - 6;
        rect(ctx, 5, y, right - 5, 1, (y + 1) % 3 === 0 ? "#526071" : "#445161");
      }

      // Diagonal dashed white landing strip
      for (let i = 0; i < 11; i++) {
        const rx = 8 + i * 6;
        const ry = 12 - Math.floor(i * 0.45);
        rect(ctx, rx, ry, 3, 1, isSunk ? "#64748b" : "#f1f5f9");
      }

      // Bow twin yellow catapult tracks
      if (!isSunk) {
        rect(ctx, w - 26, 7, 14, 1, "#fbbf24");
        rect(ctx, w - 24, 11, 13, 1, "#fbbf24");
      }

      // Team trim stripe
      rect(ctx, 6, 6, 2, 8, teamTrim);

      // Control Island superstructure + cyan windows
      const islandX = Math.floor(w * 0.56);
      rect(ctx, islandX, 13, 14, 4, "#64748b");
      rect(ctx, islandX + 1, 12, 12, 3, "#94a3b8");
      rect(ctx, islandX + 3, 13, 5, 2, isSunk ? "#334155" : "#38bdf8");
      rect(ctx, islandX + 10, 13, 2, 2, "#1e293b");

      // 4 Miniature Pixel Fighter Jets parked on deck
      if (!isSunk) {
        const jetSpots = [
          [16, 7],
          [28, 7],
          [w - 30, 8],
          [w - 19, 11]
        ];
        jetSpots.forEach(([jx, jy]) => {
          rect(ctx, jx, jy, 5, 1, "#cbd5e1");
          rect(ctx, jx + 1, jy - 2, 2, 5, "#94a3b8");
          rect(ctx, jx + 4, jy, 2, 1, "#ffffff");
          rect(ctx, jx + 2, jy, 1, 1, "#0284c7");
        });
      }
    } else if (key === "battleship") {
      // 4-cell Battleship (80x20): steel hull + warm teak wood deck planks + twin turrets + bridge + funnel
      for (let y = 4; y <= 15; y++) {
        const taper = Math.abs(y - 9.5);
        const left = taper > 4.5 ? 5 : 4;
        const right = w - 3 - Math.floor(Math.max(0, taper - 1) * 3.2);
        rect(ctx, left, y, right - left, 1, "#64748b");
      }
      rect(ctx, 5, 4, w - 16, 1, "#cbd5e1");
      rect(ctx, 5, 15, w - 18, 1, "#334155");

      // Teak wood planks
      for (let y = 6; y <= 13; y++) {
        const taper = Math.abs(y - 9.5);
        const right = w - 7 - Math.floor(Math.max(0, taper - 0.5) * 3.1);
        for (let x = 6; x < right; x++) {
          const plank = (x + y * 3) % 5 === 0 ? "#b7793c" : (x + y) % 4 === 0 ? "#dfa364" : "#c98b4c";
          rect(ctx, x, y, 1, 1, isSunk ? "#4b382a" : plank);
        }
      }

      // Team trim band
      rect(ctx, 6, 7, 2, 6, teamTrim);

      // Central armored superstructure + glowing cyan bridge + funnel
      const midX = Math.floor(w * 0.43);
      rect(ctx, midX - 6, 6, 15, 8, "#475569");
      rect(ctx, midX - 4, 7, 11, 6, "#94a3b8");
      rect(ctx, midX, 8, 5, 4, "#cbd5e1");
      rect(ctx, midX + 3, 8, 2, 4, isSunk ? "#334155" : "#38bdf8");
      // Funnel smokestack
      rect(ctx, midX - 5, 8, 3, 4, "#1e293b");
      rect(ctx, midX - 4, 9, 1, 2, "#0f172a");

      // Aft turret (pointing left)
      const aftX = 15;
      rect(ctx, aftX, 7, 6, 6, "#64748b");
      rect(ctx, aftX + 1, 8, 4, 4, "#cbd5e1");
      rect(ctx, aftX - 5, 8, 5, 1, "#94a3b8");
      rect(ctx, aftX - 5, 11, 5, 1, "#94a3b8");

      // Forward turret (pointing right)
      const fwdX = w - 25;
      rect(ctx, fwdX, 7, 6, 6, "#64748b");
      rect(ctx, fwdX + 1, 8, 4, 4, "#cbd5e1");
      rect(ctx, fwdX + 6, 8, 6, 1, "#e2e8f0");
      rect(ctx, fwdX + 6, 11, 6, 1, "#e2e8f0");
    } else if (key === "cruiser") {
      // 3-cell Cruiser (60x20): sleek armored steel deck, helipad, VLS missile grid, bridge, front gun
      for (let y = 4; y <= 15; y++) {
        const taper = Math.abs(y - 9.5);
        const left = taper > 4 ? 5 : 4;
        const right = w - 3 - Math.floor(Math.max(0, taper - 0.5) * 3.1);
        rect(ctx, left, y, right - left, 1, "#64748b");
      }
      rect(ctx, 5, 5, w - 16, 1, "#cbd5e1");
      rect(ctx, 5, 14, w - 16, 1, "#334155");

      for (let y = 6; y <= 13; y++) {
        const taper = Math.abs(y - 9.5);
        const right = w - 8 - Math.floor(Math.max(0, taper) * 2.9);
        rect(ctx, 6, y, right - 6, 1, y % 2 === 0 ? "#4e5c6e" : "#5c6c80");
      }

      // Aft helipad + team crest
      rect(ctx, 7, 7, 8, 6, "#334155");
      rect(ctx, 9, 8, 4, 4, teamTrim);

      // Bridge tower + cyan glass + funnel
      rect(ctx, 19, 7, 13, 6, "#64748b");
      rect(ctx, 22, 8, 8, 4, "#cbd5e1");
      rect(ctx, 27, 8, 2, 4, isSunk ? "#334155" : "#38bdf8");
      rect(ctx, 20, 9, 2, 2, "#1e293b");

      // Forward VLS missile bay + main gun turret
      rect(ctx, 34, 7, 6, 6, "#334155");
      rect(ctx, 35, 8, 1, 1, "#94a3b8");
      rect(ctx, 38, 8, 1, 1, "#94a3b8");
      rect(ctx, 35, 11, 1, 1, "#94a3b8");
      rect(ctx, 38, 11, 1, 1, "#94a3b8");

      rect(ctx, 42, 7, 5, 6, "#94a3b8");
      rect(ctx, 43, 8, 3, 4, "#e2e8f0");
      rect(ctx, 47, 9, 5, 2, "#f8fafc");
    } else if (key === "submarine") {
      // 3-cell Submarine (60x20): dark graphite stealth hull, stern fins, raised conning sail
      for (let y = 5; y <= 14; y++) {
        const dy = Math.abs(y - 9.5);
        const left = 6 + Math.floor(dy * 0.9);
        const right = w - 4 - Math.floor(dy * dy * 0.52);
        rect(ctx, left, y, right - left, 1, "#2b3544");
      }
      // Stern hydroplane tail stabilizers
      rect(ctx, 4, 4, 4, 12, "#1e293b");
      rect(ctx, 5, 6, 2, 8, "#475569");

      // Specular dorsal highlight ridge
      rect(ctx, 11, 7, w - 21, 2, "#475569");
      rect(ctx, 13, 6, w - 26, 1, "#64748b");
      rect(ctx, 10, 13, w - 19, 1, "#18202c");

      // Team stripe near bow
      rect(ctx, w - 16, 8, 2, 4, teamTrim);

      // Conning tower sail + periscope
      rect(ctx, 24, 7, 11, 6, "#1e293b");
      rect(ctx, 25, 8, 9, 4, "#475569");
      rect(ctx, 28, 9, 3, 2, isSunk ? "#334155" : "#94a3b8");
      rect(ctx, 32, 9, 2, 2, isSunk ? "#475569" : "#38bdf8");
    } else {
      // 2-cell Destroyer / Patrol Boat (40x20)
      for (let y = 5; y <= 14; y++) {
        const taper = Math.abs(y - 9.5);
        const left = taper > 3.5 ? 5 : 4;
        const right = w - 3 - Math.floor(Math.max(0, taper - 0.4) * 2.9);
        rect(ctx, left, y, right - left, 1, "#64748b");
      }
      rect(ctx, 5, 6, w - 14, 1, "#cbd5e1");
      rect(ctx, 5, 13, w - 14, 1, "#334155");
      rect(ctx, 6, 7, 2, 6, teamTrim);

      rect(ctx, 11, 7, 10, 6, "#94a3b8");
      rect(ctx, 13, 8, 6, 4, "#cbd5e1");
      rect(ctx, 17, 8, 2, 4, isSunk ? "#334155" : "#38bdf8");
      rect(ctx, 23, 8, 4, 4, "#e2e8f0");
      rect(ctx, 27, 9, 5, 2, "#f8fafc");
    }

    outlineFromAlpha(ctx, w, h, isSunk ? "#431407" : "#0b1322");

    if (isSunk) {
      for (let i = 0; i < length; i++) {
        const cx = i * CELL_PX + 10;
        rect(ctx, cx - 3, 7, 6, 6, "#0f172a");
        rect(ctx, cx - 2, 8, 4, 4, "#451a03");
        rect(ctx, cx - 1, 9, 2, 2, "#ea580c");
      }
      rect(ctx, 6, 6, w - 14, 1, teamDark);
    }

    return c;
  }

  function buildHitRunnerSprite(teamIndex) {
    const w = 32;
    const h = 16;
    const c = makeCanvas(w, h);
    const ctx = c.getContext("2d");
    const hulls = { 1: "#e11d48", 2: "#0284c7", 3: "#d97706", 4: "#9333ea" };
    const decks = { 1: "#fda4af", 2: "#7dd3fc", 3: "#fde68a", 4: "#e9d5ff" };
    const hull = hulls[teamIndex] || "#0284c7";
    const deck = decks[teamIndex] || "#7dd3fc";

    for (let y = 4; y <= 11; y++) {
      const taper = Math.abs(y - 7.5);
      const right = w - 2 - Math.floor(taper * 2.4);
      rect(ctx, 3, y, right - 3, 1, hull);
    }
    rect(ctx, 5, 6, 15, 4, deck);
    rect(ctx, 14, 6, 4, 4, "#ffffff");
    rect(ctx, 16, 7, 2, 2, "#fde047");
    outlineFromAlpha(ctx, w, h, "#0b1322");
    return c;
  }

  class PixelSpriteAtlas {
    constructor() {
      this.cellPx = CELL_PX;
      this.oceanTiles = [];
      for (let i = 0; i < 12; i++) {
        this.oceanTiles.push(buildOceanTile(i));
      }

      this.ships = {};
      this.shipUrls = {};
      const specs = [
        ["carrier", 5],
        ["battleship", 4],
        ["cruiser", 3],
        ["submarine", 3],
        ["destroyer", 2]
      ];

      [1, 2].forEach((teamIdx) => {
        this.ships[teamIdx] = {};
        this.shipUrls[teamIdx] = {};
        specs.forEach(([key, len]) => {
          const intact = buildShipSprite(key, len, teamIdx, false);
          const sunk = buildShipSprite(key, len, teamIdx, true);
          this.ships[teamIdx][key] = { intact, sunk };
          this.shipUrls[teamIdx][key] = intact.toDataURL("image/png");
        });
      });

      this.runners = {
        1: buildHitRunnerSprite(1),
        2: buildHitRunnerSprite(2)
      };
    }

    getOceanTile(r, c) {
      const idx = Math.floor(hash2d(c, r, 99) * this.oceanTiles.length) % this.oceanTiles.length;
      return this.oceanTiles[idx];
    }

    getShipSprite(teamIndex, key, isSunk) {
      const teamPack = this.ships[teamIndex] || this.ships[1];
      const entry = teamPack[key] || teamPack.destroyer;
      return isSunk ? entry.sunk : entry.intact;
    }

    getShipThumbUrl(teamIndex, key) {
      const teamPack = this.shipUrls[teamIndex] || this.shipUrls[1];
      return teamPack[key] || teamPack.destroyer;
    }
  }

  global.PixelSprites = new PixelSpriteAtlas();
})(window);
