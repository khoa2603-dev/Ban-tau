(function (global) {
  "use strict";

  const COL_LABELS = "ABCDEFGHIJ".split("");

  class OceanCanvasRenderer {
    constructor(canvas, engine) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.engine = engine;
      this.time = 0;

      // Active FX lists
      this.projectiles = [];
      this.particles = [];
      this.debris = [];
      this.rings = [];
      this.flashes = [];
      this.shipRunners = []; // "chạy thuyền" animated racing warship on hit
      this.callouts = []; // floating kinetic labels ("TRÚNG TÀU!", "NỔ TÀU!")
      this.fireworkCooldown = 0;
      this.shakeMag = 0;

      // Drag & Drop state for placement
      this.dragState = null;

      this.width = 960;
      this.height = 500;
      this.dpr = 1;
      this.layout = null;

      this._bindEvents();
      this.resize();
    }

    _bindEvents() {
      global.addEventListener("resize", () => this.resize());

      this.canvas.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const pt = this._clientToCanvas(e.clientX, e.clientY);
        this._handlePointerDown(pt.x, pt.y);
      });

      global.addEventListener("pointermove", (e) => {
        const pt = this._clientToCanvas(e.clientX, e.clientY);
        this._handlePointerMove(pt.x, pt.y);
      });

      global.addEventListener("pointerup", (e) => {
        if (e.button !== 0) return;
        const pt = this._clientToCanvas(e.clientX, e.clientY);
        this._handlePointerUp(pt.x, pt.y);
      });

      this.canvas.addEventListener("mouseleave", () => {
        if (!this.dragState) {
          this.engine.placement.hoverCell = null;
          this.engine.battle.hoverTargetCell = null;
        }
      });

      this.canvas.addEventListener("contextmenu", (e) => {
        if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
          e.preventDefault();
          const pt = this._clientToCanvas(e.clientX, e.clientY);
          const hit = this._hitTestGrid(pt.x, pt.y, this.layout?.grids?.active);
          if (hit && this.engine.teams[hit.teamIndex].grid[hit.row][hit.col].shipId) {
            this.engine.rotatePlacedShipAt(hit.row, hit.col);
          } else {
            this.engine.toggleOrientation();
          }
        }
      });
    }

    resize() {
      const stage = this.canvas.parentElement;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const w = Math.max(320, Math.floor(rect.width || 960));
      const h = Math.max(380, Math.floor(rect.height || 500));
      this.dpr = Math.min(2, global.devicePixelRatio || 1);
      this.width = w;
      this.height = h;
      this.canvas.width = Math.floor(w * this.dpr);
      this.canvas.height = Math.floor(h * this.dpr);
      this._computeLayout();
    }

    _clientToCanvas(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * this.width,
        y: ((clientY - rect.top) / Math.max(1, rect.height)) * this.height
      };
    }

    _computeLayout() {
      const gridSize = this.engine.config.gridSize;
      const padHeader = 28;
      const padOuter = 18;

      if (this.engine.screen === "placement") {
        const topReserve = 66;
        const availW = this.width - padOuter * 2 - padHeader;
        const availH = this.height - topReserve - padOuter - padHeader - 14;
        const boardPx = Math.max(220, Math.min(availW, availH, 500));
        const cellSize = boardPx / gridSize;
        const totalW = boardPx + padHeader;
        const startX = (this.width - totalW) * 0.5 + padHeader;
        const startY = topReserve + padHeader + Math.max(2, (availH - boardPx) * 0.42);

        this.layout = {
          mode: "placement",
          grids: {
            active: {
              teamIndex: this.engine.placement.teamIndex,
              x: startX,
              y: startY,
              size: boardPx,
              cellSize
            }
          }
        };
      } else {
        const gapBetween = Math.max(36, Math.min(76, this.width * 0.065));
        const topBannerReserve = 50;
        const bottomToastReserve = 26;
        const availPerGridW = (this.width - padOuter * 2 - gapBetween - padHeader * 2) / 2;
        const availH = this.height - topBannerReserve - bottomToastReserve - padHeader - 24;
        const boardPx = Math.max(170, Math.min(availPerGridW, availH, 415));
        const cellSize = boardPx / gridSize;

        const pairWidth = boardPx * 2 + padHeader * 2 + gapBetween;
        const leftOriginX = (this.width - pairWidth) * 0.5 + padHeader;
        const rightOriginX = leftOriginX + boardPx + gapBetween + padHeader;
        const originY = topBannerReserve + padHeader + Math.max(4, (availH - boardPx) * 0.42);

        this.layout = {
          mode: "battle",
          grids: {
            team1: { teamIndex: 1, x: leftOriginX, y: originY, size: boardPx, cellSize },
            team2: { teamIndex: 2, x: rightOriginX, y: originY, size: boardPx, cellSize }
          }
        };
      }

      this.engine.lastLayoutMetrics = {
        width: this.width,
        height: this.height,
        coordNote: "Origin top-left of canvas; x right, y down",
        grids: this.layout.grids
      };
    }

    _hitTestGrid(px, py, gridRect) {
      if (!gridRect) return null;
      const { x, y, size, cellSize } = gridRect;
      if (px < x || py < y || px >= x + size || py >= y + size) return null;
      const col = Math.floor((px - x) / cellSize);
      const row = Math.floor((py - y) / cellSize);
      const max = this.engine.config.gridSize;
      if (row < 0 || row >= max || col < 0 || col >= max) return null;
      return { row, col, teamIndex: gridRect.teamIndex };
    }

    _handlePointerDown(px, py) {
      if (!this.layout) return;

      if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
        const hit = this._hitTestGrid(px, py, this.layout.grids.active);
        if (!hit) return;
        const team = this.engine.teams[hit.teamIndex];
        const shipId = team.grid[hit.row][hit.col].shipId;
        if (shipId) {
          const ship = team.ships.find((s) => s.id === shipId);
          this.dragState = {
            shipId,
            startX: px,
            startY: py,
            offsetRow: hit.row - ship.row,
            offsetCol: hit.col - ship.col,
            orientation: ship.orientation,
            dragging: false,
            targetRow: ship.row,
            targetCol: ship.col
          };
          this.engine.selectShip(shipId);
        } else {
          this.dragState = {
            emptyClick: true,
            row: hit.row,
            col: hit.col,
            startX: px,
            startY: py
          };
        }
        return;
      }

      if (this.engine.screen === "battle" && this.engine.subPhase === "firing") {
        const targetTeam = this.engine.battle.shooterTeam === 1 ? 2 : 1;
        const targetGrid = targetTeam === 1 ? this.layout.grids.team1 : this.layout.grids.team2;
        const hit = this._hitTestGrid(px, py, targetGrid);
        if (hit) {
          this.engine.fireAt(targetTeam, hit.row, hit.col);
        }
      }
    }

    _handlePointerMove(px, py) {
      if (!this.layout) return;

      if (this.engine.screen === "placement" && this.engine.subPhase === "placing") {
        const hit = this._hitTestGrid(px, py, this.layout.grids.active);
        if (this.dragState && !this.dragState.emptyClick) {
          const dist = Math.hypot(px - this.dragState.startX, py - this.dragState.startY);
          if (dist > 7) {
            this.dragState.dragging = true;
          }
          if (this.dragState.dragging && hit) {
            this.dragState.targetRow = hit.row - this.dragState.offsetRow;
            this.dragState.targetCol = hit.col - this.dragState.offsetCol;
            this.engine.placement.hoverCell = {
              row: this.dragState.targetRow,
              col: this.dragState.targetCol
            };
          }
          this.canvas.style.cursor = this.dragState.dragging ? "grabbing" : "grab";
          return;
        }

        this.engine.placement.hoverCell = hit ? { row: hit.row, col: hit.col } : null;
        if (hit && this.engine.teams[hit.teamIndex].grid[hit.row][hit.col].shipId) {
          this.canvas.style.cursor = "grab";
        } else {
          this.canvas.style.cursor = hit ? "pointer" : "default";
        }
        return;
      }

      if (this.engine.screen === "battle" && this.engine.subPhase === "firing") {
        const targetTeam = this.engine.battle.shooterTeam === 1 ? 2 : 1;
        const targetGrid = targetTeam === 1 ? this.layout.grids.team1 : this.layout.grids.team2;
        const hit = this._hitTestGrid(px, py, targetGrid);
        if (hit) {
          const cell = this.engine.teams[targetTeam].grid[hit.row][hit.col];
          this.engine.battle.hoverTargetCell = cell.shot ? null : hit;
          this.canvas.style.cursor = cell.shot ? "not-allowed" : "crosshair";
        } else {
          this.engine.battle.hoverTargetCell = null;
          this.canvas.style.cursor = "default";
        }
        return;
      }

      this.canvas.style.cursor = "default";
    }

    _handlePointerUp(px, py) {
      if (!this.dragState) return;
      const ds = this.dragState;
      this.dragState = null;

      if (this.engine.screen !== "placement" || this.engine.subPhase !== "placing") return;

      if (ds.emptyClick) {
        const hit = this._hitTestGrid(px, py, this.layout?.grids?.active);
        if (hit) {
          this.engine.placeShip(hit.row, hit.col);
        }
        return;
      }

      if (ds.dragging) {
        this.engine.moveShip(ds.shipId, ds.targetRow, ds.targetCol, ds.orientation);
      } else {
        // Tap/click on an already-placed ship rotates it in place!
        const hit = this._hitTestGrid(px, py, this.layout?.grids?.active);
        if (hit) {
          this.engine.rotatePlacedShipAt(hit.row, hit.col);
        }
      }
    }

    consumeFxQueue() {
      this._computeLayout();
      while (this.engine.fxQueue.length > 0) {
        const ev = this.engine.fxQueue.shift();
        if (ev.type === "projectile") {
          this._spawnProjectile(ev);
        } else if (ev.type === "ship_hit") {
          this._spawnShipHitFx(ev.teamIndex, ev.row, ev.col);
        } else if (ev.type === "ship_explode") {
          this._spawnShipExplodeFx(ev.teamIndex, ev.ship);
        } else if (ev.type === "miss_splash") {
          this._spawnMissSplashFx(ev.teamIndex, ev.row, ev.col);
        }
      }
    }

    _cellCenter(teamIndex, row, col) {
      if (!this.layout || !this.layout.grids) return { x: this.width / 2, y: this.height / 2, cellSize: 40 };
      const g =
        this.layout.mode === "placement"
          ? this.layout.grids.active
          : teamIndex === 1
          ? this.layout.grids.team1
          : this.layout.grids.team2;
      return {
        x: g.x + (col + 0.5) * g.cellSize,
        y: g.y + (row + 0.5) * g.cellSize,
        cellSize: g.cellSize
      };
    }

    _spawnProjectile(ev) {
      const target = this._cellCenter(ev.toTeam, ev.row, ev.col);
      const fromGrid = ev.fromTeam === 1 ? this.layout.grids.team1 : this.layout.grids.team2;
      const startX = fromGrid ? fromGrid.x + fromGrid.size * 0.5 : this.width * 0.5;
      const startY = fromGrid ? fromGrid.y + fromGrid.size * 0.45 : this.height * 0.5;

      this.flashes.push({ x: startX, y: startY, r: target.cellSize * 0.9, life: 0, maxLife: 0.22, color: "#fef08a" });
      this.rings.push({ x: startX, y: startY, r: 4, maxR: target.cellSize * 0.9, life: 0, maxLife: 0.35, color: "#bae6fd" });

      this.projectiles.push({
        startX,
        startY,
        endX: target.x,
        endY: target.y,
        cellSize: target.cellSize,
        elapsed: 0,
        duration: ev.duration || 0.42,
        team: ev.fromTeam
      });
    }

    _spawnMissSplashFx(teamIndex, row, col) {
      const c = this._cellCenter(teamIndex, row, col);
      this.rings.push({ x: c.x, y: c.y, r: 3, maxR: c.cellSize * 0.78, life: 0, maxLife: 0.5, color: "#e0f2fe" });
      this.rings.push({ x: c.x, y: c.y, r: 4, maxR: c.cellSize * 1.18, life: -0.1, maxLife: 0.65, color: "#38bdf8" });

      for (let i = 0; i < 22; i++) {
        const upBias = -65 - Math.random() * 95;
        const spreadX = (Math.random() - 0.5) * 85;
        this.particles.push({
          x: c.x + (Math.random() - 0.5) * 8,
          y: c.y,
          vx: spreadX,
          vy: upBias,
          gravity: 230,
          size: 3 + Math.random() * 3,
          life: 0,
          maxLife: 0.48 + Math.random() * 0.28,
          color: i % 3 === 0 ? "#ffffff" : i % 3 === 1 ? "#bae6fd" : "#38bdf8"
        });
      }

      this.callouts.push({
        x: c.x,
        y: c.y - c.cellSize * 0.3,
        text: "TRƯỢT!",
        color: "#bae6fd",
        life: 0,
        maxLife: 0.85
      });
    }

    _spawnShipHitFx(teamIndex, row, col) {
      const c = this._cellCenter(teamIndex, row, col);
      this.shakeMag = Math.max(this.shakeMag, 8);
      this.flashes.push({ x: c.x, y: c.y, r: c.cellSize * 1.15, life: 0, maxLife: 0.26, color: "#fef08a" });
      this.rings.push({ x: c.x, y: c.y, r: 4, maxR: c.cellSize * 1.35, life: 0, maxLife: 0.55, color: "#fb923c" });
      this.rings.push({ x: c.x, y: c.y, r: 2, maxR: c.cellSize * 0.95, life: -0.06, maxLife: 0.45, color: "#fef08a" });

      // Pixel-art "chạy thuyền" burning warship surging across waves on hit!
      const dir = teamIndex === 1 ? -1 : 1;
      this.shipRunners.push({
        x: c.x - dir * c.cellSize * 0.9,
        y: c.y,
        dir,
        speed: c.cellSize * 2.45,
        cellSize: c.cellSize,
        teamIndex,
        life: 0,
        maxLife: 1.25
      });

      this.callouts.push({
        x: c.x,
        y: c.y - c.cellSize * 0.45,
        text: "TRÚNG TÀU!",
        color: "#fde047",
        life: 0,
        maxLife: 1.0
      });

      for (let i = 0; i < 34; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 35 + Math.random() * 140;
        const colors = ["#fef08a", "#fb923c", "#ef4444", "#f97316", "#64748b", "#bae6fd"];
        this.particles.push({
          x: c.x,
          y: c.y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          gravity: 120,
          size: 3 + Math.random() * 4,
          life: 0,
          maxLife: 0.48 + Math.random() * 0.42,
          color: colors[i % colors.length]
        });
      }
    }

    _spawnShipExplodeFx(teamIndex, ship) {
      this.shakeMag = 18;
      let avgX = 0;
      let avgY = 0;
      let cellSz = 40;

      ship.cells.forEach((cell, idx) => {
        const c = this._cellCenter(teamIndex, cell.row, cell.col);
        avgX += c.x;
        avgY += c.y;
        cellSz = c.cellSize;
        const delay = idx * 0.085;

        this.flashes.push({
          x: c.x,
          y: c.y,
          r: c.cellSize * 1.45,
          life: -delay,
          maxLife: 0.34,
          color: "#ffffff"
        });
        this.rings.push({
          x: c.x,
          y: c.y,
          r: 4,
          maxR: c.cellSize * 1.9,
          life: -delay,
          maxLife: 0.8,
          color: idx % 2 === 0 ? "#fde047" : "#ef4444"
        });
        this.rings.push({
          x: c.x,
          y: c.y,
          r: 4,
          maxR: c.cellSize * 1.35,
          life: -delay - 0.08,
          maxLife: 0.65,
          color: "#fb923c"
        });

        for (let i = 0; i < 28; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 45 + Math.random() * 195;
          const colors = ["#ffffff", "#fef08a", "#fb923c", "#ef4444", "#334155", "#94a3b8"];
          this.particles.push({
            x: c.x,
            y: c.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 65,
            gravity: 145,
            size: 3.5 + Math.random() * 5.5,
            life: -delay,
            maxLife: 0.72 + Math.random() * 0.58,
            color: colors[i % colors.length]
          });
        }

        for (let d = 0; d < 6; d++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 55 + Math.random() * 145;
          this.debris.push({
            x: c.x,
            y: c.y,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 85,
            rot: Math.random() * Math.PI,
            vRot: (Math.random() - 0.5) * 14,
            w: 5 + Math.random() * 5,
            h: 3 + Math.random() * 3,
            color: d % 2 === 0 ? "#f97316" : "#475569",
            life: -delay,
            maxLife: 0.9 + Math.random() * 0.4
          });
        }
      });

      if (ship.cells.length > 0) {
        avgX /= ship.cells.length;
        avgY /= ship.cells.length;
        this.callouts.push({
          x: avgX,
          y: avgY - cellSz * 0.55,
          text: "NỔ TÀU!",
          color: "#fef08a",
          big: true,
          life: 0,
          maxLife: 1.5
        });
      }
    }

    _spawnFireworkBurst() {
      const x = this.width * (0.15 + Math.random() * 0.7);
      const y = this.height * (0.14 + Math.random() * 0.45);
      const winColor = this.engine.winner === 1 ? "#fb7185" : "#38bdf8";
      const palette = [winColor, "#fde047", "#ffffff", "#fb923c"];
      const mainColor = palette[Math.floor(Math.random() * palette.length)];
      this.rings.push({ x, y, r: 4, maxR: 58, life: 0, maxLife: 0.65, color: mainColor });
      for (let i = 0; i < 24; i++) {
        const ang = (Math.PI * 2 * i) / 24;
        const spd = 50 + Math.random() * 110;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          gravity: 55,
          size: 3 + Math.random() * 2.5,
          life: 0,
          maxLife: 0.75 + Math.random() * 0.35,
          color: i % 3 === 0 ? "#fef08a" : mainColor
        });
      }
    }

    update(dt) {
      this.time += dt;
      this.consumeFxQueue();

      if (this.shakeMag > 0) {
        this.shakeMag = Math.max(0, this.shakeMag - dt * 30);
      }

      if (this.engine.screen === "victory") {
        this.fireworkCooldown -= dt;
        if (this.fireworkCooldown <= 0) {
          this._spawnFireworkBurst();
          this.fireworkCooldown = 0.65;
        }
      }

      if (this.engine.screen === "battle" && this.layout?.grids) {
        [1, 2].forEach((tIdx) => {
          const team = this.engine.teams[tIdx];
          if (!team) return;
          const size = this.engine.config.gridSize;
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const cell = team.grid[r][c];
              if (cell.shot && cell.hit && Math.random() < dt * 2.2) {
                const pos = this._cellCenter(tIdx, r, c);
                this.particles.push({
                  x: pos.x + (Math.random() - 0.5) * pos.cellSize * 0.28,
                  y: pos.y - pos.cellSize * 0.1,
                  vx: (Math.random() - 0.5) * 14 + 6,
                  vy: -22 - Math.random() * 18,
                  gravity: -6,
                  size: 3 + Math.random() * 3,
                  life: 0,
                  maxLife: 0.75 + Math.random() * 0.35,
                  color: Math.random() < 0.3 ? "rgba(251, 146, 60, 0.8)" : "rgba(148, 163, 184, 0.5)"
                });
              }
            }
          }
        });
      }

      this.projectiles = this.projectiles.filter((p) => {
        p.elapsed += dt;
        const t = Math.min(1, p.elapsed / p.duration);
        const arc = Math.sin(t * Math.PI) * 68;
        const px = p.startX + (p.endX - p.startX) * t;
        const py = p.startY + (p.endY - p.startY) * t - arc;
        for (let k = 0; k < 2; k++) {
          this.particles.push({
            x: px + (Math.random() - 0.5) * 4,
            y: py + (Math.random() - 0.5) * 4,
            vx: (Math.random() - 0.5) * 20,
            vy: -12 + (Math.random() - 0.5) * 16,
            gravity: 0,
            size: 2.5 + Math.random() * 2.5,
            life: 0,
            maxLife: 0.28,
            color: k === 0 ? "#fde047" : p.team === 1 ? "#fb7185" : "#38bdf8"
          });
        }
        return p.elapsed < p.duration;
      });

      this.flashes = this.flashes.filter((f) => {
        f.life += dt;
        return f.life < f.maxLife;
      });

      this.rings = this.rings.filter((r) => {
        r.life += dt;
        return r.life < r.maxLife;
      });

      this.shipRunners = this.shipRunners.filter((sr) => {
        sr.life += dt;
        if (sr.life > 0) {
          sr.x += sr.dir * sr.speed * dt;
          if (Math.random() < dt * 28) {
            this.particles.push({
              x: sr.x - sr.dir * sr.cellSize * 0.5,
              y: sr.y + (Math.random() - 0.5) * sr.cellSize * 0.25,
              vx: -sr.dir * (25 + Math.random() * 45),
              vy: -15 - Math.random() * 25,
              gravity: 40,
              size: 2.5 + Math.random() * 2.5,
              life: 0,
              maxLife: 0.38,
              color: Math.random() < 0.45 ? "#fb923c" : "#e0f2fe"
            });
          }
        }
        return sr.life < sr.maxLife;
      });

      this.debris = this.debris.filter((d) => {
        d.life += dt;
        if (d.life >= 0) {
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.vy += d.gravity * dt;
          d.rot += d.vRot * dt;
        }
        return d.life < d.maxLife;
      });

      this.particles = this.particles.filter((pt) => {
        pt.life += dt;
        if (pt.life >= 0) {
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          pt.vy += pt.gravity * dt;
        }
        return pt.life < pt.maxLife;
      });

      this.callouts = this.callouts.filter((co) => {
        co.life += dt;
        co.y -= dt * 24;
        return co.life < co.maxLife;
      });
    }

    render() {
      const ctx = this.ctx;
      if (!ctx) return;
      this._computeLayout();

      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      if (this.shakeMag > 0.2) {
        const dx = (Math.random() - 0.5) * this.shakeMag;
        const dy = (Math.random() - 0.5) * this.shakeMag;
        ctx.translate(dx, dy);
      }

      this._drawOceanBackground(ctx);

      if (this.engine.screen === "placement" && this.layout?.grids.active) {
        const g = this.layout.grids.active;
        const team = this.engine.teams[g.teamIndex];
        this._drawGridPanel(ctx, g, team, {
          revealAllShips: true,
          isTargetable: false,
          radarActive: true,
          label: `${team.name} — Sắp xếp hạm đội`
        });
        this._drawPlacementPreview(ctx, g, team);
      } else if (
        (this.engine.screen === "battle" || this.engine.screen === "victory") &&
        this.layout?.grids.team1 &&
        this.layout?.grids.team2
      ) {
        const g1 = this.layout.grids.team1;
        const g2 = this.layout.grids.team2;
        const t1 = this.engine.teams[1];
        const t2 = this.engine.teams[2];
        const shooter = this.engine.battle.shooterTeam;
        const firing = this.engine.screen === "battle" && this.engine.subPhase === "firing";
        const revealWinnerShips = this.engine.screen === "victory";

        this._drawSeaChannelDivider(ctx, g1, g2);

        this._drawGridPanel(ctx, g1, t1, {
          revealAllShips: revealWinnerShips,
          isTargetable: firing && shooter === 2,
          radarActive: firing && shooter === 2,
          label: `Vùng biển: ${t1.name}`
        });

        this._drawGridPanel(ctx, g2, t2, {
          revealAllShips: revealWinnerShips,
          isTargetable: firing && shooter === 1,
          radarActive: firing && shooter === 1,
          label: `Vùng biển: ${t2.name}`
        });
      }

      this._drawFxLayer(ctx);
      ctx.restore();
    }

    _drawOceanBackground(ctx) {
      const grad = ctx.createRadialGradient(
        this.width * 0.5,
        this.height * 0.45,
        60,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.78
      );
      grad.addColorStop(0, "#0c3c68");
      grad.addColorStop(0.55, "#082848");
      grad.addColorStop(1, "#051629");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);

      // Subtle drifting pixel-stepped horizontal wave flecks outside boards
      ctx.fillStyle = "rgba(125, 211, 252, 0.12)";
      for (let i = 0; i < 24; i++) {
        const wx = Math.floor(((i * 97 + this.time * (10 + (i % 4) * 4)) % (this.width + 60)) - 30);
        const wy = Math.floor((i * 53) % this.height);
        ctx.fillRect(wx, wy, 10 + (i % 3) * 4, 2);
      }
    }

    _drawSeaChannelDivider(ctx, g1, g2) {
      const midX = (g1.x + g1.size + g2.x - 28) * 0.5;
      const topY = Math.min(g1.y, g2.y) - 10;
      const botY = Math.max(g1.y + g1.size, g2.y + g2.size) + 8;

      ctx.save();
      const lineGrad = ctx.createLinearGradient(midX, topY, midX, botY);
      lineGrad.addColorStop(0, "rgba(56, 189, 248, 0)");
      lineGrad.addColorStop(0.5, "rgba(125, 211, 252, 0.42)");
      lineGrad.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.strokeStyle = lineGrad;
      ctx.setLineDash([7, 7]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(midX, topY);
      ctx.lineTo(midX, botY);
      ctx.stroke();

      const midY = (topY + botY) * 0.5;
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(6, 24, 46, 0.92)";
      ctx.strokeStyle = "rgba(125, 211, 252, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(midX, midY, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#7dd3fc";
      ctx.font = '800 9.5px "Be Vietnam Pro", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("VS", midX, midY + 0.5);
      ctx.restore();
    }

    _drawGridPanel(ctx, g, team, opts) {
      const { x, y, size, cellSize } = g;
      const gridSize = this.engine.config.gridSize;
      const isT1 = team.index === 1;
      const accentColor = isT1 ? "#fda4af" : "#7dd3fc";
      const glowColor = isT1 ? "rgba(244, 63, 94, 0.25)" : "rgba(14, 165, 233, 0.25)";

      ctx.save();

      ctx.shadowColor = opts.isTargetable ? "rgba(245, 158, 11, 0.45)" : glowColor;
      ctx.shadowBlur = opts.isTargetable ? 22 : 14;
      ctx.fillStyle = "#0e3e6b";
      ctx.fillRect(x, y, size, size);
      ctx.shadowBlur = 0;

      // Board Header Title
      ctx.font = '800 13.5px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = accentColor;
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(opts.label, x, y - 22);

      // Clip interior for pixel ocean tiles, radar & pixel warships
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, size, size);
      ctx.clip();

      ctx.imageSmoothingEnabled = false;
      const atlas = global.PixelSprites;

      // Draw mottled hand-crafted pixel ocean tiles
      for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
          const cx = x + c * cellSize;
          const cy = y + r * cellSize;
          const tile = atlas.getOceanTile(r, c);
          ctx.drawImage(tile, cx, cy, cellSize + 0.5, cellSize + 0.5);

          // Gently drifting pixel foam flecks on water
          const waveOffset = Math.floor((this.time * 10 + r * 7 + c * 11) % cellSize);
          if ((r + c) % 3 === 0) {
            ctx.fillStyle = "rgba(143, 211, 244, 0.28)";
            const pxSz = Math.max(2, Math.floor(cellSize / 10));
            ctx.fillRect(cx + waveOffset * 0.7, cy + cellSize * 0.65, pxSz * 2.5, pxSz * 0.7);
          }
        }
      }

      // Subtle radar sweep on active board
      if (opts.radarActive) {
        const cx = x + size * 0.5;
        const cy = y + size * 0.5;
        const sweepAngle = this.time * 1.25;
        const rad = size * 0.72;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(sweepAngle);
        const sweepGrad = ctx.createLinearGradient(0, 0, rad, 0);
        sweepGrad.addColorStop(0, "rgba(125, 211, 252, 0.14)");
        sweepGrad.addColorStop(1, "rgba(125, 211, 252, 0)");
        ctx.fillStyle = sweepGrad;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, rad, -0.38, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Draw pixel-art ships
      team.ships.forEach((ship) => {
        if (!ship.placed) return;
        // Hide original ship while actively being dragged
        if (this.dragState && this.dragState.dragging && this.dragState.shipId === ship.id) return;
        if (opts.revealAllShips || ship.sunk) {
          this._drawWarshipHull(ctx, g, ship, team.index);
        }
      });

      ctx.restore(); // end interior clip

      // Crisp pixel grid lines
      ctx.strokeStyle = "rgba(125, 211, 252, 0.24)";
      ctx.lineWidth = 1;
      for (let i = 0; i <= gridSize; i++) {
        const vx = x + i * cellSize;
        const hy = y + i * cellSize;
        ctx.beginPath();
        ctx.moveTo(vx, y);
        ctx.lineTo(vx, y + size);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x, hy);
        ctx.lineTo(x + size, hy);
        ctx.stroke();
      }

      // Outer tactical pixel frame
      ctx.strokeStyle = opts.isTargetable ? "#fbbf24" : isT1 ? "rgba(251, 113, 133, 0.72)" : "rgba(56, 189, 248, 0.72)";
      ctx.lineWidth = opts.isTargetable ? 2.6 : 2;
      ctx.strokeRect(x, y, size, size);

      if (opts.isTargetable) {
        const bl = 12;
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 3;
        const corners = [
          [x - 5, y - 5, 1, 1],
          [x + size + 5, y - 5, -1, 1],
          [x - 5, y + size + 5, 1, -1],
          [x + size + 5, y + size + 5, -1, -1]
        ];
        corners.forEach(([cx, cy, dx, dy]) => {
          ctx.beginPath();
          ctx.moveTo(cx, cy + dy * bl);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx + dx * bl, cy);
          ctx.stroke();
        });
      }

      // Coordinate labels
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.fillStyle = "#bae6fd";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let i = 0; i < gridSize; i++) {
        ctx.fillText(COL_LABELS[i] || String(i + 1), x + (i + 0.5) * cellSize, y - 11);
        ctx.fillText(String(i + 1), x - 14, y + (i + 0.5) * cellSize);
      }

      // Shots overlay
      for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
          const cell = team.grid[r][c];
          if (!cell.shot) continue;
          const cx = x + (c + 0.5) * cellSize;
          const cy = y + (r + 0.5) * cellSize;

          if (!cell.hit) {
            ctx.strokeStyle = "rgba(186, 230, 253, 0.6)";
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.arc(cx, cy, cellSize * 0.28, 0, Math.PI * 2);
            ctx.stroke();

            ctx.fillStyle = "rgba(224, 242, 254, 0.88)";
            ctx.fillRect(cx - 3, cy - 3, 6, 6);
          } else {
            const ship = team.ships.find((s) => s.id === cell.shipId);
            this._drawHitCellEffect(ctx, cx, cy, cellSize, ship?.sunk, r, c);
          }
        }
      }

      // Target hover crosshair
      if (opts.isTargetable && this.engine.battle.hoverTargetCell) {
        const hc = this.engine.battle.hoverTargetCell;
        if (hc.teamIndex === team.index) {
          const hx = x + hc.col * cellSize;
          const hy = y + hc.row * cellSize;
          const cx = hx + cellSize * 0.5;
          const cy = hy + cellSize * 0.5;
          const pulse = 1 + Math.sin(this.time * 8) * 0.08;

          ctx.fillStyle = "rgba(251, 191, 36, 0.26)";
          ctx.fillRect(hx + 1, hy + 1, cellSize - 2, cellSize - 2);

          ctx.strokeStyle = "#fde047";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(cx, cy, cellSize * 0.35 * pulse, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(cx - cellSize * 0.45, cy);
          ctx.lineTo(cx - cellSize * 0.14, cy);
          ctx.moveTo(cx + cellSize * 0.14, cy);
          ctx.lineTo(cx + cellSize * 0.45, cy);
          ctx.moveTo(cx, cy - cellSize * 0.45);
          ctx.lineTo(cx, cy - cellSize * 0.14);
          ctx.moveTo(cx, cy + cellSize * 0.14);
          ctx.lineTo(cx, cy + cellSize * 0.45);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    _drawWarshipHull(ctx, g, ship, teamIndex, previewState = null) {
      const { x, y, cellSize } = g;
      const isH = ship.orientation === "H";
      const spanW = (isH ? ship.length : 1) * cellSize;
      const spanH = (isH ? 1 : ship.length) * cellSize;
      const sx = x + ship.col * cellSize;
      const sy = y + ship.row * cellSize;

      const sprite = global.PixelSprites.getShipSprite(teamIndex, ship.key, Boolean(ship.sunk));
      const bob = previewState ? 0 : Math.sin(this.time * 2.5 + ship.row + ship.col) * 1.1;

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      if (previewState === "valid") ctx.globalAlpha = 0.82;
      else if (previewState === "invalid") ctx.globalAlpha = 0.55;

      // Pixel water shadow beneath ship
      ctx.fillStyle = "rgba(3, 14, 28, 0.42)";
      if (isH) {
        ctx.fillRect(sx + 4, sy + cellSize * 0.24 + bob + 3, spanW - 6, cellSize * 0.62);
      } else {
        ctx.fillRect(sx + cellSize * 0.24 + 3, sy + 4 + bob, cellSize * 0.62, spanH - 6);
      }

      // Animated pixel bow/stern water foam wake
      if (!previewState && !ship.sunk) {
        const wakeTick = Math.floor(this.time * 3 + ship.row) % 2;
        ctx.fillStyle = "rgba(186, 230, 253, 0.45)";
        const pxW = Math.max(2, Math.floor(cellSize / 8));
        if (isH) {
          ctx.fillRect(sx - pxW * (1 + wakeTick), sy + cellSize * 0.35 + bob, pxW * 2, pxW);
          ctx.fillRect(sx - pxW * (1 + wakeTick), sy + cellSize * 0.62 + bob, pxW * 2, pxW);
        } else {
          ctx.fillRect(sx + cellSize * 0.35, sy - pxW * (1 + wakeTick) + bob, pxW, pxW * 2);
          ctx.fillRect(sx + cellSize * 0.62, sy - pxW * (1 + wakeTick) + bob, pxW, pxW * 2);
        }
      }

      const cx = sx + spanW * 0.5;
      const cy = sy + spanH * 0.5 + bob;
      ctx.translate(cx, cy);
      if (!isH) ctx.rotate(Math.PI / 2);

      const drawW = ship.length * cellSize;
      const drawH = cellSize;
      ctx.drawImage(sprite, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

      ctx.restore();
    }

    _drawHitCellEffect(ctx, cx, cy, cellSize, isSunk, r, c) {
      const t = this.time * 7 + r * 1.4 + c * 2.2;
      const flicker = Math.sin(t) * 0.16 + 1;

      ctx.fillStyle = isSunk ? "rgba(15, 23, 42, 0.45)" : "rgba(127, 29, 29, 0.65)";
      ctx.beginPath();
      ctx.arc(cx, cy, cellSize * 0.35, 0, Math.PI * 2);
      ctx.fill();

      if (!isSunk) {
        ctx.save();
        ctx.translate(cx, cy + Math.sin(this.time * 8.5 + c) * 1.8);
        ctx.rotate(Math.sin(this.time * 6.5 + r) * 0.12);
        ctx.fillStyle = "#334155";
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(-cellSize * 0.3, cellSize * 0.1);
        ctx.lineTo(cellSize * 0.24, cellSize * 0.1);
        ctx.lineTo(cellSize * 0.34, -cellSize * 0.05);
        ctx.lineTo(-cellSize * 0.22, -cellSize * 0.05);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Stepped pixel flame look
      const outerR = cellSize * (isSunk ? 0.22 : 0.28) * flicker;
      const grad = ctx.createRadialGradient(cx, cy - 2, 1, cx, cy - 2, outerR);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.3, "#fef08a");
      grad.addColorStop(0.65, "#f97316");
      grad.addColorStop(1, "rgba(220, 38, 38, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy - 2, outerR, 0, Math.PI * 2);
      ctx.fill();
    }

    _drawPlacementPreview(ctx, g, team) {
      let targetRow = null;
      let targetCol = null;
      let orient = this.engine.placement.orientation;
      let shipId = this.engine.placement.selectedShipId;

      if (this.dragState && this.dragState.dragging) {
        shipId = this.dragState.shipId;
        targetRow = this.dragState.targetRow;
        targetCol = this.dragState.targetCol;
        orient = this.dragState.orientation;
      } else if (this.engine.placement.hoverCell) {
        targetRow = this.engine.placement.hoverCell.row;
        targetCol = this.engine.placement.hoverCell.col;
      }

      if (targetRow === null || !shipId) return;
      const ship = team.ships.find((s) => s.id === shipId);
      if (!ship) return;

      // Ignore hover preview over an already-placed ship unless dragging
      if (!this.dragState?.dragging && ship.placed) return;

      const check = this.engine.canPlaceShip(team.index, ship.id, targetRow, targetCol, orient);
      const previewShip = { ...ship, row: targetRow, col: targetCol, orientation: orient };

      const max = this.engine.config.gridSize;
      check.cells.forEach((cell) => {
        if (cell.row < 0 || cell.row >= max || cell.col < 0 || cell.col >= max) return;
        ctx.fillStyle = check.valid ? "rgba(34, 197, 94, 0.34)" : "rgba(239, 68, 68, 0.42)";
        ctx.fillRect(
          g.x + cell.col * g.cellSize + 1,
          g.y + cell.row * g.cellSize + 1,
          g.cellSize - 2,
          g.cellSize - 2
        );
      });

      if (check.valid || this.dragState?.dragging) {
        this._drawWarshipHull(ctx, g, previewShip, team.index, check.valid ? "valid" : "invalid");
      }
    }

    _drawFxLayer(ctx) {
      this.flashes.forEach((f) => {
        if (f.life < 0) return;
        const p = f.life / f.maxLife;
        const alpha = Math.max(0, 1 - p);
        const rad = f.r * (0.6 + p * 0.8);
        const grad = ctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, rad);
        grad.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
        grad.addColorStop(0.45, `rgba(253, 224, 71, ${alpha * 0.8})`);
        grad.addColorStop(1, "rgba(249, 115, 22, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, rad, 0, Math.PI * 2);
        ctx.fill();
      });

      this.rings.forEach((r) => {
        if (r.life < 0) return;
        const p = r.life / r.maxLife;
        const rad = r.r + (r.maxR - r.r) * p;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 3.5 * (1 - p * 0.55);
        ctx.beginPath();
        ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      });

      // Pixel-art "chạy thuyền" surging burning warship
      this.shipRunners.forEach((sr) => {
        const p = sr.life / sr.maxLife;
        const alpha = p < 0.16 ? p / 0.16 : Math.max(0, 1 - (p - 0.16) / 0.84);
        const bob = Math.sin(sr.life * 24) * 3.5;
        const tilt = Math.sin(sr.life * 17) * 0.12;
        const w = sr.cellSize * 1.65;
        const h = sr.cellSize * 0.82;
        const runnerSprite = global.PixelSprites.runners[sr.teamIndex] || global.PixelSprites.runners[1];

        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = alpha;
        ctx.translate(sr.x, sr.y + bob);
        if (sr.dir < 0) ctx.scale(-1, 1);
        ctx.rotate(tilt);

        // Twin pixel foam wakes
        ctx.fillStyle = "rgba(224, 242, 254, 0.92)";
        for (let k = 0; k < 5; k++) {
          ctx.fillRect(-w * 0.5 - k * 5, -h * 0.18 - k * 2, 4, 2);
          ctx.fillRect(-w * 0.5 - k * 5, h * 0.18 + k * 2, 4, 2);
        }

        ctx.drawImage(runnerSprite, -w * 0.5, -h * 0.5, w, h);

        // Fire plume on deck
        const flameGrad = ctx.createRadialGradient(-w * 0.05, -h * 0.25, 1, -w * 0.05, -h * 0.25, h * 0.55);
        flameGrad.addColorStop(0, "#ffffff");
        flameGrad.addColorStop(0.4, "#fde047");
        flameGrad.addColorStop(1, "rgba(239, 68, 68, 0)");
        ctx.fillStyle = flameGrad;
        ctx.beginPath();
        ctx.arc(-w * 0.05, -h * 0.25, h * 0.55, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });

      this.projectiles.forEach((p) => {
        const t = Math.min(1, p.elapsed / p.duration);
        const arc = Math.sin(t * Math.PI) * 68;
        const px = p.startX + (p.endX - p.startX) * t;
        const py = p.startY + (p.endY - p.startY) * t - arc;
        const shellScale = 1 + Math.sin(t * Math.PI) * 0.45;

        ctx.save();
        const lockR = Math.max(8, (1 - t) * p.cellSize * 0.85 + p.cellSize * 0.22);
        ctx.strokeStyle = "rgba(253, 224, 71, 0.8)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.endX, p.endY, lockR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
        ctx.beginPath();
        ctx.ellipse(
          p.startX + (p.endX - p.startX) * t,
          p.startY + (p.endY - p.startY) * t,
          8 * (1.1 - Math.sin(t * Math.PI) * 0.35),
          4 * (1.1 - Math.sin(t * Math.PI) * 0.35),
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();

        ctx.shadowColor = "#f97316";
        ctx.shadowBlur = 16;
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#f97316";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(px, py, 6.2 * shellScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });

      this.debris.forEach((d) => {
        if (d.life < 0) return;
        const alpha = Math.max(0, 1 - d.life / d.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(d.x, d.y);
        ctx.rotate(d.rot);
        ctx.fillStyle = d.color;
        ctx.fillRect(-d.w * 0.5, -d.h * 0.5, d.w, d.h);
        ctx.restore();
      });

      this.particles.forEach((pt) => {
        if (pt.life < 0) return;
        const alpha = Math.max(0, 1 - pt.life / pt.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = pt.color;
        // Crisp square pixel sparks!
        const sz = Math.round(pt.size);
        ctx.fillRect(Math.round(pt.x - sz * 0.5), Math.round(pt.y - sz * 0.5), sz, sz);
        ctx.restore();
      });

      this.callouts.forEach((co) => {
        const p = co.life / co.maxLife;
        const alpha = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = co.big ? '800 18px "Be Vietnam Pro", sans-serif' : '800 14px "Be Vietnam Pro", sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 4;
        ctx.strokeStyle = "rgba(6, 18, 36, 0.92)";
        ctx.strokeText(co.text, co.x, co.y);
        ctx.fillStyle = co.color;
        ctx.fillText(co.text, co.x, co.y);
        ctx.restore();
      });
    }
  }

  global.OceanCanvasRenderer = OceanCanvasRenderer;
})(window);
