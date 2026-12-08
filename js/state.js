(function (global) {
  "use strict";

  const SHIP_CATALOG = {
    carrier: { key: "carrier", name: "Hàng không mẫu hạm", length: 5 },
    battleship: { key: "battleship", name: "Thiết giáp hạm", length: 4 },
    cruiser: { key: "cruiser", name: "Tuần dương hạm", length: 3 },
    submarine: { key: "submarine", name: "Tàu ngầm chiến thuật", length: 3 },
    destroyer: { key: "destroyer", name: "Khu trục hạm", length: 2 }
  };

  const FLEET_PRESETS = {
    standard: ["carrier", "battleship", "cruiser", "submarine", "destroyer"],
    balanced: ["battleship", "cruiser", "submarine", "destroyer"],
    quick: ["battleship", "cruiser", "destroyer"],
    grand8: ["carrier", "carrier", "battleship", "battleship", "cruiser", "submarine", "destroyer", "destroyer"],
    mega10: [
      "carrier",
      "carrier",
      "battleship",
      "battleship",
      "cruiser",
      "cruiser",
      "submarine",
      "submarine",
      "destroyer",
      "destroyer"
    ]
  };

  const SHOT_PATTERNS = {
    single: [[0, 0]],
    quad2x2: [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 1]
    ],
    cross5: [
      [0, 0],
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1]
    ],
    grenade3x3: [
      [-1, -1],
      [-1, 0],
      [-1, 1],
      [0, -1],
      [0, 0],
      [0, 1],
      [1, -1],
      [1, 0],
      [1, 1]
    ]
  };

  function createEmptyGrid(size) {
    return Array.from({ length: size }, () =>
      Array.from({ length: size }, () => ({
        shipId: null,
        shot: false,
        hit: false,
        hitTime: null
      }))
    );
  }

  function buildFleetFromKeys(keys) {
    return keys.map((key, idx) => {
      const base = SHIP_CATALOG[key] || SHIP_CATALOG.destroyer;
      return {
        id: `ship-${idx}-${base.key}`,
        key: base.key,
        name: base.name,
        length: base.length,
        placed: false,
        row: -1,
        col: -1,
        orientation: "H", // 'H' | 'V'
        cells: [],
        hits: 0,
        sunk: false,
        sunkTime: null
      };
    });
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  const TEAM_META = {
    1: { index: 1, defaultName: "Hạm Đội Đỏ", shortLabel: "Đội 1", hex: "#f43f5e", colorInt: 0xf43f5e, emissiveInt: 0x9f1239 },
    2: { index: 2, defaultName: "Hạm Đội Xanh", shortLabel: "Đội 2", hex: "#0ea5e9", colorInt: 0x0ea5e9, emissiveInt: 0x075985 },
    3: { index: 3, defaultName: "Hạm Đội Vàng", shortLabel: "Đội 3", hex: "#f59e0b", colorInt: 0xf59e0b, emissiveInt: 0x92400e },
    4: { index: 4, defaultName: "Hạm Đội Tím", shortLabel: "Đội 4", hex: "#a855f7", colorInt: 0xa855f7, emissiveInt: 0x581c87 }
  };

  function createTeamState(teamIndex, name, gridSize, fleetKeys, hopeStarsPerTeam = 1) {
    return {
      index: teamIndex,
      name,
      grid: createEmptyGrid(gridSize),
      ships: buildFleetFromKeys(fleetKeys),
      shotsFired: 0,
      hitsLanded: 0,
      questionsCorrect: 0,
      stealsWon: 0,
      hopeStarsLeft: hopeStarsPerTeam,
      hopeStarArmed: false,
      eliminated: false
    };
  }

  class GameEngine {
    constructor() {
      this.screen = "host"; // 'host' | 'placement' | 'battle' | 'victory'
      this.subPhase = "setup";
      this.simTime = 0;

      this.config = {
        teamCount: 2, // 2 or 4
        team1Name: TEAM_META[1].defaultName,
        team2Name: TEAM_META[2].defaultName,
        team3Name: TEAM_META[3].defaultName,
        team4Name: TEAM_META[4].defaultName,
        gridSize: 8,
        placementSeconds: 60,
        questionSeconds: 30,
        fleetPreset: "standard",
        customFleetCounts: {
          carrier: 1,
          battleship: 1,
          cruiser: 1,
          submarine: 1,
          destroyer: 1
        },
        shuffleQuestions: true,
        showExplanation: true,
        stealRule: "pass_back",
        hopeStarsPerTeam: 1,
        shotMode: "single", // 'single' | 'quad2x2' | 'cross5'
        matchMinutes: 0 // 0 = unlimited, or 30/40/45 minutes
      };

      this.teams = { 1: null, 2: null, 3: null, 4: null };

      this.placement = {
        teamIndex: 1,
        timeLeft: 60,
        selectedShipId: null,
        orientation: "H",
        hoverCell: null
      };

      this.battle = {
        questionOwnerTeam: 1,
        answeringTeam: 1,
        shooterTeam: null,
        isStealAttempt: false,
        hopeStarActive: false,
        hopeStarResult: null, // 'correct_grenade' | 'wrong_penalty' | null
        ammoType: "single", // 'single' | 'quad2x2' | 'cross5' | 'grenade3x3'
        penaltyShotsLeft: 0,
        questionTimeLeft: null,
        lastQuestionTickSec: 0,
        timedOut: false,
        matchTimeLeft: null,
        lastMatchTickSec: 0,
        hitStreak: 0,
        roundNumber: 0,
        questionDeck: [],
        deckCursor: 0,
        currentQuestion: null,
        disabledIndices: [],
        chosenCorrectIndex: null,
        lastWrongIndex: null,
        questionCollapsed: false,
        hoverTargetCell: null,
        pendingTimers: [] // deterministic timers advanced in stepSimulation
      };

      this.winner = null;
      this.inspectingFinalBoard = false;

      // Visual FX callbacks registered by canvas / main UI
      this.listeners = new Set();
      this.fxQueue = [];
      this.lastLayoutMetrics = null;
    }

    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    emit(eventName = "state", detail = null) {
      this.listeners.forEach((fn) => fn(eventName, detail, this));
    }

    getFleetKeys() {
      if (this.config.fleetPreset !== "custom") {
        return [...(FLEET_PRESETS[this.config.fleetPreset] || FLEET_PRESETS.standard)];
      }
      const keys = [];
      const order = ["carrier", "battleship", "cruiser", "submarine", "destroyer"];
      order.forEach((k) => {
        const count = Math.max(0, Math.min(5, this.config.customFleetCounts[k] || 0));
        for (let i = 0; i < count; i++) keys.push(k);
      });
      return keys;
    }

    validateSetup(questionsCount) {
      const fleetKeys = this.getFleetKeys();
      if (fleetKeys.length === 0) {
        return "Hãy chọn ít nhất 1 tàu chiến cho đội hình.";
      }
      const maxShipLen = Math.max(...fleetKeys.map((k) => SHIP_CATALOG[k].length));
      if (maxShipLen > this.config.gridSize) {
        return `Tàu dài ${maxShipLen} ô không vừa lưới ${this.config.gridSize}×${this.config.gridSize}.`;
      }
      const totalCells = fleetKeys.reduce((sum, k) => sum + SHIP_CATALOG[k].length, 0);
      if (totalCells > this.config.gridSize * this.config.gridSize - 2) {
        return "Tổng số ô tàu quá lớn so với kích thước bản đồ.";
      }
      if (questionsCount < 1) {
        return "Cần ít nhất 1 câu hỏi trong ngân hàng câu hỏi để bắt đầu trận đấu.";
      }
      if (!Number.isFinite(this.config.placementSeconds) || this.config.placementSeconds < 10) {
        return "Thời gian xếp tàu tối thiểu là 10 giây.";
      }
      return null;
    }

    getTeamCount() {
      const c = Number(this.config.teamCount);
      return c === 4 ? 4 : c === 3 ? 3 : 2;
    }

    getActiveTeamIndices() {
      return Array.from({ length: this.getTeamCount() }, (_, i) => i + 1);
    }

    isTeamEliminated(teamIndex) {
      const t = this.teams[teamIndex];
      return !t || Boolean(t.eliminated);
    }

    getAliveTeamIndices() {
      return this.getActiveTeamIndices().filter((idx) => !this.isTeamEliminated(idx));
    }

    getNextAliveTeam(fromTeamIndex) {
      const active = this.getActiveTeamIndices();
      const startPos = active.indexOf(fromTeamIndex);
      for (let step = 1; step <= active.length; step++) {
        const candidate = active[(startPos + step + active.length) % active.length];
        if (!this.isTeamEliminated(candidate)) {
          return candidate;
        }
      }
      return fromTeamIndex;
    }

    getAliveOpponents(teamIndex) {
      return this.getAliveTeamIndices().filter((idx) => idx !== teamIndex);
    }

    startNewMatch(questions) {
      const fleetKeys = this.getFleetKeys();
      const active = this.getActiveTeamIndices();
      const stars = Math.max(0, Math.min(3, parseInt(this.config.hopeStarsPerTeam ?? 1, 10) || 0));

      this.teams = { 1: null, 2: null, 3: null, 4: null };
      active.forEach((idx) => {
        const key = `team${idx}Name`;
        const cleanName = String(this.config[key] || "").trim() || TEAM_META[idx].defaultName;
        this.config[key] = cleanName;
        this.teams[idx] = createTeamState(idx, cleanName, this.config.gridSize, fleetKeys, stars);
      });

      const deck = questions.map((q) => ({ ...q, options: [...q.options] }));
      this.battle = {
        questionOwnerTeam: 1,
        answeringTeam: 1,
        shooterTeam: null,
        isStealAttempt: false,
        hopeStarActive: false,
        hopeStarResult: null,
        ammoType: "single",
        penaltyShotsLeft: 0,
        questionTimeLeft: null,
        lastQuestionTickSec: 0,
        timedOut: false,
        matchTimeLeft: this.config.matchMinutes > 0 ? this.config.matchMinutes * 60 : null,
        lastMatchTickSec: this.config.matchMinutes > 0 ? this.config.matchMinutes * 60 : 0,
        hitStreak: 0,
        roundNumber: 0,
        questionDeck: this.config.shuffleQuestions ? shuffleArray(deck) : deck,
        deckCursor: 0,
        currentQuestion: null,
        disabledIndices: [],
        chosenCorrectIndex: null,
        lastWrongIndex: null,
        questionCollapsed: false,
        hoverTargetCell: null,
        pendingTimers: []
      };

      this.winner = null;
      this.winReason = "fleet_sunk";
      this.inspectingFinalBoard = false;
      this.fxQueue = [];
      this.enterPlacementGate(1);
    }

    returnToHost() {
      this.screen = "host";
      this.subPhase = "setup";
      this.battle.pendingTimers = [];
      this.fxQueue = [];
      this.emit("screen");
    }

    enterPlacementGate(teamIndex) {
      this.screen = "placement";
      this.subPhase = "gate";
      const team = this.teams[teamIndex];
      this.placement = {
        teamIndex,
        timeLeft: this.config.placementSeconds,
        selectedShipId: team.ships[0] ? team.ships[0].id : null,
        orientation: "H",
        hoverCell: null,
        lastTickSec: Math.ceil(this.config.placementSeconds)
      };
      this.emit("screen");
    }

    beginActivePlacement() {
      if (this.screen !== "placement" || this.subPhase !== "gate") return;
      this.subPhase = "placing";
      this.emit("placement_start");
    }

    setOrientation(orient) {
      this.placement.orientation = orient === "V" ? "V" : "H";
      global.NavalAudio.playRotate();
      this.emit("placement_update");
    }

    toggleOrientation() {
      this.setOrientation(this.placement.orientation === "H" ? "V" : "H");
    }

    selectShip(shipId) {
      this.placement.selectedShipId = shipId;
      this.emit("placement_update");
    }

    getShipCells(row, col, length, orientation) {
      const cells = [];
      for (let i = 0; i < length; i++) {
        cells.push({
          row: orientation === "V" ? row + i : row,
          col: orientation === "H" ? col + i : col
        });
      }
      return cells;
    }

    canPlaceShip(teamIndex, shipId, row, col, orientation) {
      const team = this.teams[teamIndex];
      const ship = team.ships.find((s) => s.id === shipId);
      if (!ship) return { valid: false, cells: [] };
      const size = this.config.gridSize;
      const cells = this.getShipCells(row, col, ship.length, orientation);
      for (const c of cells) {
        if (c.row < 0 || c.row >= size || c.col < 0 || c.col >= size) {
          return { valid: false, cells };
        }
        const existingId = team.grid[c.row][c.col].shipId;
        if (existingId && existingId !== shipId) {
          return { valid: false, cells };
        }
      }
      return { valid: true, cells };
    }

    removeShipFromGrid(teamIndex, shipId) {
      const team = this.teams[teamIndex];
      const ship = team.ships.find((s) => s.id === shipId);
      if (!ship || !ship.placed) return;
      ship.cells.forEach((c) => {
        if (team.grid[c.row][c.col].shipId === shipId) {
          team.grid[c.row][c.col].shipId = null;
        }
      });
      ship.placed = false;
      ship.row = -1;
      ship.col = -1;
      ship.cells = [];
    }

    placeShip(row, col) {
      if (this.screen !== "placement" || this.subPhase !== "placing") return false;
      const team = this.teams[this.placement.teamIndex];
      const existingAtCell = team.grid[row]?.[col]?.shipId;

      // If clicking an already-placed ship when user doesn't have an unplaced ship targeted there,
      // or clicking the same ship, pick it up to reposition!
      if (existingAtCell && existingAtCell !== this.placement.selectedShipId) {
        const picked = team.ships.find((s) => s.id === existingAtCell);
        this.removeShipFromGrid(team.index, existingAtCell);
        this.placement.selectedShipId = existingAtCell;
        if (picked) this.placement.orientation = picked.orientation;
        this.emit("placement_update");
        return true;
      }

      let ship = team.ships.find((s) => s.id === this.placement.selectedShipId);
      if (!ship) {
        ship = team.ships.find((s) => !s.placed) || team.ships[0];
        if (!ship) return false;
        this.placement.selectedShipId = ship.id;
      }

      // If this ship is already placed and user clicked on its own cells, pick it up
      if (ship.placed && existingAtCell === ship.id) {
        this.removeShipFromGrid(team.index, ship.id);
        this.emit("placement_update");
        return true;
      }

      const check = this.canPlaceShip(team.index, ship.id, row, col, this.placement.orientation);
      if (!check.valid) return false;

      if (ship.placed) {
        this.removeShipFromGrid(team.index, ship.id);
      }

      check.cells.forEach((c) => {
        team.grid[c.row][c.col].shipId = ship.id;
      });
      ship.placed = true;
      ship.row = row;
      ship.col = col;
      ship.orientation = this.placement.orientation;
      ship.cells = check.cells;

      global.NavalAudio.playPlaceShip();

      // Auto-select next unplaced ship
      const nextUnplaced = team.ships.find((s) => !s.placed);
      if (nextUnplaced) {
        this.placement.selectedShipId = nextUnplaced.id;
      }
      this.emit("placement_update");
      return true;
    }

    moveShip(shipId, targetRow, targetCol, orientOverride = null) {
      if (this.screen !== "placement" || this.subPhase !== "placing") return false;
      const team = this.teams[this.placement.teamIndex];
      const ship = team.ships.find((s) => s.id === shipId);
      if (!ship) return false;

      const oldPlaced = ship.placed;
      const oldRow = ship.row;
      const oldCol = ship.col;
      const oldOrient = ship.orientation;
      const targetOrient = orientOverride || ship.orientation || this.placement.orientation;

      if (oldPlaced) {
        this.removeShipFromGrid(team.index, ship.id);
      }

      const check = this.canPlaceShip(team.index, ship.id, targetRow, targetCol, targetOrient);
      if (!check.valid) {
        if (oldPlaced) {
          const restore = this.canPlaceShip(team.index, ship.id, oldRow, oldCol, oldOrient);
          if (restore.valid) {
            restore.cells.forEach((c) => {
              team.grid[c.row][c.col].shipId = ship.id;
            });
            ship.placed = true;
            ship.row = oldRow;
            ship.col = oldCol;
            ship.orientation = oldOrient;
            ship.cells = restore.cells;
          }
        }
        this.emit("placement_update");
        return false;
      }

      check.cells.forEach((c) => {
        team.grid[c.row][c.col].shipId = ship.id;
      });
      ship.placed = true;
      ship.row = targetRow;
      ship.col = targetCol;
      ship.orientation = targetOrient;
      ship.cells = check.cells;
      const nextUnplaced = team.ships.find((s) => !s.placed);
      this.placement.selectedShipId = nextUnplaced ? nextUnplaced.id : ship.id;
      if (!nextUnplaced) this.placement.orientation = targetOrient;
      global.NavalAudio.playPlaceShip();
      this.emit("placement_update");
      return true;
    }

    rotatePlacedShipAt(row, col) {
      if (this.screen !== "placement" || this.subPhase !== "placing") return false;
      const team = this.teams[this.placement.teamIndex];
      const shipId = team.grid[row]?.[col]?.shipId;
      if (!shipId) return false;
      const ship = team.ships.find((s) => s.id === shipId);
      if (!ship) return false;

      const nextOrient = ship.orientation === "H" ? "V" : "H";
      const oldRow = ship.row;
      const oldCol = ship.col;
      const oldOrient = ship.orientation;

      this.removeShipFromGrid(team.index, ship.id);

      // Try anchor first, then smart shift inward if near edge
      const size = this.config.gridSize;
      const candidateAnchors = [[oldRow, oldCol]];
      if (nextOrient === "V" && oldRow + ship.length > size) {
        candidateAnchors.push([size - ship.length, oldCol]);
      } else if (nextOrient === "H" && oldCol + ship.length > size) {
        candidateAnchors.push([oldRow, size - ship.length]);
      }
      for (let shift = 1; shift < ship.length; shift++) {
        candidateAnchors.push(nextOrient === "V" ? [oldRow - shift, oldCol] : [oldRow, oldCol - shift]);
      }

      for (const [r, c] of candidateAnchors) {
        const check = this.canPlaceShip(team.index, ship.id, r, c, nextOrient);
        if (check.valid) {
          check.cells.forEach((cell) => {
            team.grid[cell.row][cell.col].shipId = ship.id;
          });
          ship.placed = true;
          ship.row = r;
          ship.col = c;
          ship.orientation = nextOrient;
          ship.cells = check.cells;
          this.placement.selectedShipId = ship.id;
          this.placement.orientation = nextOrient;
          global.NavalAudio.playRotate();
          this.emit("placement_update");
          return true;
        }
      }

      // Blocked by another ship: restore original position
      const restore = this.canPlaceShip(team.index, ship.id, oldRow, oldCol, oldOrient);
      if (restore.valid) {
        restore.cells.forEach((cell) => {
          team.grid[cell.row][cell.col].shipId = ship.id;
        });
        ship.placed = true;
        ship.row = oldRow;
        ship.col = oldCol;
        ship.orientation = oldOrient;
        ship.cells = restore.cells;
      }
      this.emit("placement_update");
      return false;
    }

    clearCurrentFleet() {
      if (this.screen !== "placement" || this.subPhase !== "placing") return;
      const team = this.teams[this.placement.teamIndex];
      team.ships.forEach((s) => this.removeShipFromGrid(team.index, s.id));
      this.placement.selectedShipId = team.ships[0]?.id || null;
      this.emit("placement_update");
    }

    autoPlaceRemainingShips(teamIndex = this.placement.teamIndex, resetAll = false) {
      const team = this.teams[teamIndex];
      if (resetAll) {
        team.ships.forEach((s) => this.removeShipFromGrid(teamIndex, s.id));
      }
      const size = this.config.gridSize;
      const toPlace = team.ships.filter((s) => !s.placed).sort((a, b) => b.length - a.length);

      for (const ship of toPlace) {
        const candidates = [];
        for (const orient of ["H", "V"]) {
          for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
              const check = this.canPlaceShip(teamIndex, ship.id, r, c, orient);
              if (check.valid) {
                candidates.push({ r, c, orient, cells: check.cells });
              }
            }
          }
        }
        if (candidates.length === 0) {
          // Backtrack: reset all and retry greedily from largest
          if (!resetAll) {
            return this.autoPlaceRemainingShips(teamIndex, true);
          }
          continue;
        }
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        pick.cells.forEach((cell) => {
          team.grid[cell.row][cell.col].shipId = ship.id;
        });
        ship.placed = true;
        ship.row = pick.r;
        ship.col = pick.c;
        ship.orientation = pick.orient;
        ship.cells = pick.cells;
      }
      global.NavalAudio.playPlaceShip();
      this.emit("placement_update");
      return true;
    }

    allShipsPlaced(teamIndex = this.placement.teamIndex) {
      return this.teams[teamIndex].ships.every((s) => s.placed);
    }

    confirmPlacement() {
      if (this.screen !== "placement") return false;
      if (!this.allShipsPlaced(this.placement.teamIndex)) return false;

      if (this.placement.teamIndex < this.getTeamCount()) {
        this.enterPlacementGate(this.placement.teamIndex + 1);
      } else {
        this.startBattlePhase();
      }
      return true;
    }

    handlePlacementTimeout() {
      this.autoPlaceRemainingShips(this.placement.teamIndex, false);
      this.subPhase = "timeout_transition";
      this.emit("placement_timeout");
    }

    proceedAfterTimeout() {
      if (this.screen !== "placement" || this.subPhase !== "timeout_transition") return;
      if (this.placement.teamIndex < this.getTeamCount()) {
        this.enterPlacementGate(this.placement.teamIndex + 1);
      } else {
        this.startBattlePhase();
      }
    }

    // BATTLE PHASE
    startBattlePhase() {
      this.screen = "battle";
      this.battle.questionOwnerTeam = 1;
      this.battle.roundNumber = 0;
      this.loadNextQuestion(1);
      this.emit("screen");
    }

    _drawQuestion() {
      if (this.battle.questionDeck.length === 0) return null;
      if (this.battle.deckCursor >= this.battle.questionDeck.length) {
        if (this.config.shuffleQuestions) {
          this.battle.questionDeck = shuffleArray(this.battle.questionDeck);
        }
        this.battle.deckCursor = 0;
      }
      const q = this.battle.questionDeck[this.battle.deckCursor];
      this.battle.deckCursor += 1;
      return q;
    }

    _resetQuestionTimer() {
      const raw = parseInt(this.config.questionSeconds ?? 30, 10);
      const sec = Number.isFinite(raw) && raw > 0 ? Math.max(5, Math.min(300, raw)) : 0;
      this.battle.questionTimeLeft = sec > 0 ? sec : null;
      this.battle.lastQuestionTickSec = sec;
      this.battle.timedOut = false;
    }

    loadNextQuestion(ownerTeam) {
      const actualOwner = this.isTeamEliminated(ownerTeam) ? this.getNextAliveTeam(ownerTeam) : ownerTeam;
      const ownerObj = this.teams[actualOwner];
      const hasArmedStar = Boolean(ownerObj && ownerObj.hopeStarArmed);
      if (hasArmedStar) {
        ownerObj.hopeStarArmed = false;
      }

      this.battle.questionOwnerTeam = actualOwner;
      this.battle.answeringTeam = actualOwner;
      this.battle.shooterTeam = null;
      this.battle.isStealAttempt = false;
      this.battle.hopeStarActive = hasArmedStar;
      this.battle.hopeStarResult = null;
      this.battle.ammoType = "single";
      this.battle.penaltyShotsLeft = 0;
      this.battle.hitStreak = 0;
      this.battle.roundNumber += 1;
      this.battle.currentQuestion = this._drawQuestion();
      this.battle.disabledIndices = [];
      this.battle.chosenCorrectIndex = null;
      this.battle.lastWrongIndex = null;
      this.battle.questionCollapsed = false;
      this._resetQuestionTimer();
      this.subPhase = "question";
      this.emit("battle_question");
    }

    handleQuestionTimeout() {
      if (this.screen !== "battle") return;
      if (this.subPhase !== "question" && this.subPhase !== "steal_question") return;
      this.battle.timedOut = true;
      this._applyAnswerOutcome(false, null);
    }

    activateHopeStar(teamIndex) {
      if (this.screen !== "battle" || this.subPhase === "victory") return false;
      const team = this.teams[teamIndex];
      if (!team || team.eliminated || team.hopeStarsLeft <= 0 || team.hopeStarArmed) return false;
      // Do not allow mid-turn activation on a team's currently active Hope Star turn
      if (
        this.battle.hopeStarActive &&
        this.battle.questionOwnerTeam === teamIndex &&
        ["question", "feedback_correct", "feedback_hope_wrong"].includes(this.subPhase)
      ) {
        return false;
      }

      team.hopeStarArmed = true;
      team.hopeStarsLeft -= 1;
      global.NavalAudio.playHopeStarCutIn();
      this.emit("hope_star_armed", { teamIndex });
      return true;
    }

    getPatternCells(targetTeamIndex, centerRow, centerCol, pattern = this.battle.ammoType) {
      const defender = this.teams[targetTeamIndex];
      if (!defender) return [];
      const size = this.config.gridSize;
      const offsets = SHOT_PATTERNS[pattern] || SHOT_PATTERNS.single;
      const cells = [];
      for (const [dr, dc] of offsets) {
        const r = centerRow + dr;
        const c = centerCol + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const cell = defender.grid[r]?.[c];
          if (cell && !cell.shot) {
            cells.push({ row: r, col: c });
          }
        }
      }
      return cells;
    }

    getGrenadeCells(targetTeamIndex, centerRow, centerCol) {
      return this.getPatternCells(targetTeamIndex, centerRow, centerCol, "grenade3x3");
    }

    toggleQuestionCollapsed(forceState = null) {
      this.battle.questionCollapsed =
        forceState === null ? !this.battle.questionCollapsed : Boolean(forceState);
      this.emit("battle_ui");
    }

    _matchesShortAnswer(userText, q) {
      const normalize = (s) =>
        String(s ?? "")
          .trim()
          .replace(/^\$+|\$+$/g, "")
          .replace(/\{,\}/g, ".")
          .replace(/,/g, ".")
          .replace(/\s+/g, "")
          .toLowerCase();

      const expected = normalize(q.answer ?? q.options?.[0] ?? "");
      const given = normalize(userText);
      if (!given || !expected) return false;
      if (given === expected) return true;
      const numG = Number(given);
      const numE = Number(expected);
      return Number.isFinite(numG) && Number.isFinite(numE) && Math.abs(numG - numE) < 1e-6;
    }

    _applyAnswerOutcome(isCorrect, wrongIndex = null) {
      const q = this.battle.currentQuestion;
      const answeringTeam = this.battle.answeringTeam;
      if (!q) return;

      if (isCorrect) {
        this.battle.timedOut = false;
        global.NavalAudio.playCorrect();
        this.teams[answeringTeam].questionsCorrect += 1;
        if (this.battle.isStealAttempt) {
          this.teams[answeringTeam].stealsWon += 1;
        }
        this.battle.chosenCorrectIndex = q.type === "short" ? 0 : q.correctIndex;
        this.battle.shooterTeam = answeringTeam;
        if (this.battle.hopeStarActive) {
          this.battle.hopeStarResult = "correct_grenade";
          this.battle.ammoType = "grenade3x3";
        } else {
          this.battle.ammoType = this.config.shotMode || "single";
        }
        this.subPhase = "feedback_correct";
        this.emit("battle_feedback");

        const hasExp = this.config.showExplanation && q.explanation;
        if (!hasExp) {
          this._scheduleTimer("enterFiring", 0.85, () => {
            if (this.screen === "battle" && this.subPhase === "feedback_correct") {
              this.enterFiringPhase();
            }
          });
        }
      } else {
        global.NavalAudio.playWrong();
        if (wrongIndex !== null) {
          this.battle.disabledIndices.push(wrongIndex);
          this.battle.lastWrongIndex = wrongIndex;
        }

        if (this.battle.hopeStarActive && this.subPhase === "question") {
          const opponent = this.getNextAliveTeam(answeringTeam);
          this.battle.chosenCorrectIndex = q.type === "short" ? 0 : q.correctIndex;
          this.battle.shooterTeam = opponent;
          this.battle.hopeStarResult = "wrong_penalty";
          this.battle.ammoType = "single";
          this.battle.penaltyShotsLeft = 1;
          this.subPhase = "feedback_hope_wrong";
          this.emit("battle_feedback");

          const hasExp = this.config.showExplanation && q.explanation;
          if (!hasExp) {
            this._scheduleTimer("enterFiring", 1.0, () => {
              if (this.screen === "battle" && this.subPhase === "feedback_hope_wrong") {
                this.enterFiringPhase();
              }
            });
          }
        } else if (this.subPhase === "question") {
          this.subPhase = "steal_offer";
          this.emit("battle_steal_offer");
        } else {
          this.battle.chosenCorrectIndex = q.type === "short" ? 0 : q.correctIndex;
          this.subPhase = "both_wrong";
          this.emit("battle_feedback");
        }
      }
    }

    submitAnswer(optionIndex) {
      if (this.screen !== "battle") return;
      if (this.subPhase !== "question" && this.subPhase !== "steal_question") return;
      const q = this.battle.currentQuestion;
      if (!q || q.type === "short") return;
      if (this.battle.disabledIndices.includes(optionIndex)) return;
      this._applyAnswerOutcome(optionIndex === q.correctIndex, optionIndex);
    }

    submitShortAnswer(userText) {
      if (this.screen !== "battle") return;
      if (this.subPhase !== "question" && this.subPhase !== "steal_question") return;
      const q = this.battle.currentQuestion;
      if (!q || q.type !== "short") return;
      this.battle.lastSubmittedShort = String(userText ?? "").trim();
      const isOk = this._matchesShortAnswer(userText, q);
      this._applyAnswerOutcome(isOk, null);
    }

    submitTeacherVerdict(isCorrect) {
      if (this.screen !== "battle") return;
      if (this.subPhase !== "question" && this.subPhase !== "steal_question") return;
      this._applyAnswerOutcome(Boolean(isCorrect), null);
    }

    acceptSteal(claimerTeamIndex = null) {
      if (this.screen !== "battle" || this.subPhase !== "steal_offer") return false;
      const owner = this.battle.questionOwnerTeam;
      const fallbackClaimer = this.getNextAliveTeam(owner);
      const claimer = claimerTeamIndex ? Number(claimerTeamIndex) : fallbackClaimer;
      if (!claimer || claimer === owner || this.isTeamEliminated(claimer)) return false;

      this.battle.answeringTeam = claimer;
      this.battle.isStealAttempt = true;
      this._resetQuestionTimer();
      this.subPhase = "steal_question";
      this.emit("battle_question");
      return true;
    }

    declineSteal() {
      if (this.screen !== "battle" || this.subPhase !== "steal_offer") return;
      const nextOwner = this.getNextAliveTeam(this.battle.questionOwnerTeam);
      this.loadNextQuestion(nextOwner);
    }

    proceedAfterFeedback() {
      if (this.screen !== "battle") return;
      this._clearTimers();
      if (this.subPhase === "feedback_correct" || this.subPhase === "feedback_hope_wrong") {
        this.enterFiringPhase();
      } else if (this.subPhase === "both_wrong") {
        const nextOwner = this.getNextAliveTeam(this.battle.questionOwnerTeam);
        this.loadNextQuestion(nextOwner);
      }
    }

    enterFiringPhase() {
      if (this.screen !== "battle") return;
      this._clearTimers();
      this.subPhase = "firing";
      this.battle.questionCollapsed = false;
      this.emit("battle_firing");
    }

    fireAt(targetTeamIndex, row, col) {
      if (this.screen !== "battle" || this.subPhase !== "firing") return false;
      const shooter = this.battle.shooterTeam;
      if (!targetTeamIndex || targetTeamIndex === shooter || this.isTeamEliminated(targetTeamIndex)) return false;

      const defender = this.teams[targetTeamIndex];

      // Area/Multi-cell volley (3x3 Hope Grenade, Cross-5, Quad 2x2)
      if (this.battle.ammoType !== "single") {
        const ammoUsed = this.battle.ammoType;
        const patchCells = this.getPatternCells(targetTeamIndex, row, col, ammoUsed);
        if (patchCells.length === 0) return false;

        this.subPhase = "shot_animating";
        this.battle.hoverTargetCell = null;
        this.battle.ammoType = "single";
        this.teams[shooter].shotsFired += patchCells.length;
        global.NavalAudio.playGrenadeLaunch();

        this.fxQueue.push({
          type: "projectile",
          fromTeam: shooter,
          toTeam: targetTeamIndex,
          row,
          col,
          isGrenade: true,
          ammoType: ammoUsed,
          patchCells,
          duration: ammoUsed === "grenade3x3" ? 0.72 : 0.65
        });

        this.emit("battle_shot_launched", { shooter, targetTeamIndex, row, col, isGrenade: true, ammoType: ammoUsed });

        this._scheduleTimer("impact", ammoUsed === "grenade3x3" ? 0.72 : 0.65, () => {
          this._resolveAreaImpact(shooter, targetTeamIndex, row, col, patchCells, ammoUsed);
        });

        return true;
      }

      const cell = defender.grid[row]?.[col];
      if (!cell || cell.shot) return false;

      this.subPhase = "shot_animating";
      this.battle.hoverTargetCell = null;
      this.teams[shooter].shotsFired += 1;
      global.NavalAudio.playCannonLaunch();

      this.fxQueue.push({
        type: "projectile",
        fromTeam: shooter,
        toTeam: targetTeamIndex,
        row,
        col,
        duration: 0.6
      });

      this.emit("battle_shot_launched", { shooter, targetTeamIndex, row, col });

      this._scheduleTimer("impact", 0.6, () => {
        this._resolveShotImpact(shooter, targetTeamIndex, row, col);
      });

      return true;
    }

    _resolveAreaImpact(shooterTeam, targetTeamIndex, centerRow, centerCol, patchCells, ammoType = "grenade3x3") {
      if (this.screen !== "battle") return;
      const defender = this.teams[targetTeamIndex];

      this.fxQueue.push({
        type: "grenade_blast",
        teamIndex: targetTeamIndex,
        row: centerRow,
        col: centerCol,
        ammoType,
        cells: patchCells
      });
      global.NavalAudio.playGrenadeBlast();

      let hitCount = 0;
      const sunkShips = [];

      patchCells.forEach(({ row, col }) => {
        const cell = defender.grid[row][col];
        if (!cell || cell.shot) return;
        cell.shot = true;

        if (cell.shipId) {
          cell.hit = true;
          cell.hitTime = this.simTime;
          this.teams[shooterTeam].hitsLanded += 1;
          hitCount += 1;

          const ship = defender.ships.find((s) => s.id === cell.shipId);
          ship.hits += 1;

          if (!ship.sunk && ship.hits >= ship.length) {
            ship.sunk = true;
            ship.sunkTime = this.simTime;
            sunkShips.push(ship);
            this.fxQueue.push({
              type: "ship_explode",
              teamIndex: targetTeamIndex,
              ship: { ...ship, cells: [...ship.cells] }
            });
          } else {
            this.fxQueue.push({
              type: "ship_hit",
              teamIndex: targetTeamIndex,
              row,
              col,
              quietCallout: hitCount > 1
            });
          }
        } else {
          cell.hit = false;
          this.fxQueue.push({
            type: "miss_splash",
            teamIndex: targetTeamIndex,
            row,
            col,
            quietCallout: true
          });
        }
      });

      if (sunkShips.length > 0) {
        global.NavalAudio.playShipExplode();
      } else if (hitCount > 0) {
        global.NavalAudio.playHitShip();
      } else {
        global.NavalAudio.playSplashMiss();
      }

      const allSunk = defender.ships.every((s) => s.sunk);
      if (allSunk && !defender.eliminated) {
        defender.eliminated = true;
      }
      const aliveTeamsAfter = this.getAliveTeamIndices();
      const matchOver = allSunk && aliveTeamsAfter.length <= 1;

      if (matchOver) {
        this.emit("battle_hit_result", {
          shooterTeam,
          targetTeamIndex,
          row: centerRow,
          col: centerCol,
          hit: hitCount > 0,
          isGrenade: ammoType === "grenade3x3",
          ammoType,
          hitCount,
          sunkShip: sunkShips[0] || null,
          eliminatedTeam: targetTeamIndex,
          matchOver: true
        });
        this._scheduleTimer("victory", sunkShips.length > 0 ? 1.15 : 0.65, () => {
          this.winner = aliveTeamsAfter.length === 1 ? aliveTeamsAfter[0] : shooterTeam;
          this.winReason = "fleet_sunk";
          this.screen = "victory";
          this.subPhase = "victory";
          global.NavalAudio.playVictory();
          this.emit("victory");
        });
        return;
      }

      if (hitCount > 0) {
        this.battle.hitStreak += hitCount;
        this.subPhase = "firing";
        this.emit("battle_hit_result", {
          shooterTeam,
          targetTeamIndex,
          row: centerRow,
          col: centerCol,
          hit: true,
          isGrenade: ammoType === "grenade3x3",
          ammoType,
          hitCount,
          sunkShip: sunkShips[0] || null,
          eliminatedTeam: allSunk ? targetTeamIndex : null,
          matchOver: false
        });
      } else {
        this.battle.hitStreak = 0;
        this.emit("battle_hit_result", {
          shooterTeam,
          targetTeamIndex,
          row: centerRow,
          col: centerCol,
          hit: false,
          isGrenade: ammoType === "grenade3x3",
          ammoType,
          hitCount: 0,
          sunkShip: null,
          eliminatedTeam: null,
          matchOver: false
        });

        this._scheduleTimer("nextTurn", 0.85, () => {
          if (this.screen !== "battle") return;
          const nextOwner =
            this.config.stealRule === "pass_back"
              ? this.getNextAliveTeam(shooterTeam)
              : this.getNextAliveTeam(this.battle.questionOwnerTeam);
          this.loadNextQuestion(nextOwner);
        });
      }
    }

    _resolveShotImpact(shooterTeam, targetTeamIndex, row, col) {
      if (this.screen !== "battle") return;
      const defender = this.teams[targetTeamIndex];
      const cell = defender.grid[row][col];
      cell.shot = true;

      const wasPenaltyShot = this.battle.penaltyShotsLeft > 0;
      if (wasPenaltyShot) {
        this.battle.penaltyShotsLeft = 0;
      }

      if (cell.shipId) {
        cell.hit = true;
        cell.hitTime = this.simTime;
        this.teams[shooterTeam].hitsLanded += 1;
        if (!wasPenaltyShot) {
          this.battle.hitStreak += 1;
        }

        const ship = defender.ships.find((s) => s.id === cell.shipId);
        ship.hits += 1;

        const isSunk = ship.hits >= ship.length;
        if (isSunk) {
          ship.sunk = true;
          ship.sunkTime = this.simTime;
          global.NavalAudio.playShipExplode();
          this.fxQueue.push({
            type: "ship_explode",
            teamIndex: targetTeamIndex,
            ship: { ...ship, cells: [...ship.cells] }
          });
        } else {
          global.NavalAudio.playHitShip();
          this.fxQueue.push({
            type: "ship_hit",
            teamIndex: targetTeamIndex,
            row,
            col
          });
        }

        const allSunk = defender.ships.every((s) => s.sunk);
        if (allSunk && !defender.eliminated) {
          defender.eliminated = true;
        }
        const aliveTeamsAfter = this.getAliveTeamIndices();
        const matchOver = allSunk && aliveTeamsAfter.length <= 1;

        if (matchOver) {
          this.emit("battle_hit_result", {
            shooterTeam,
            targetTeamIndex,
            row,
            col,
            hit: true,
            penaltyShot: wasPenaltyShot,
            sunkShip: isSunk ? ship : null,
            eliminatedTeam: targetTeamIndex,
            matchOver: true
          });
          this._scheduleTimer("victory", isSunk ? 1.15 : 0.6, () => {
            this.winner = aliveTeamsAfter.length === 1 ? aliveTeamsAfter[0] : shooterTeam;
            this.winReason = "fleet_sunk";
            this.screen = "victory";
            this.subPhase = "victory";
            global.NavalAudio.playVictory();
            this.emit("victory");
          });
          return;
        }

        if (wasPenaltyShot) {
          this.battle.hitStreak = 0;
          this.emit("battle_hit_result", {
            shooterTeam,
            targetTeamIndex,
            row,
            col,
            hit: true,
            penaltyShot: true,
            sunkShip: isSunk ? ship : null,
            eliminatedTeam: allSunk ? targetTeamIndex : null,
            matchOver: false
          });
          this._scheduleTimer("nextTurn", 0.85, () => {
            if (this.screen !== "battle") return;
            const nextOwner = this.getNextAliveTeam(this.battle.questionOwnerTeam);
            this.loadNextQuestion(nextOwner);
          });
          return;
        }

        // Normal hit -> same team shoots again until miss!
        this.subPhase = "firing";
        this.emit("battle_hit_result", {
          shooterTeam,
          targetTeamIndex,
          row,
          col,
          hit: true,
          sunkShip: isSunk ? ship : null,
          eliminatedTeam: allSunk ? targetTeamIndex : null,
          matchOver: false
        });
      } else {
        cell.hit = false;
        global.NavalAudio.playSplashMiss();
        this.fxQueue.push({
          type: "miss_splash",
          teamIndex: targetTeamIndex,
          row,
          col
        });
        this.battle.hitStreak = 0;
        this.emit("battle_hit_result", {
          shooterTeam,
          targetTeamIndex,
          row,
          col,
          hit: false,
          penaltyShot: wasPenaltyShot,
          sunkShip: null,
          eliminatedTeam: null,
          matchOver: false
        });

        this._scheduleTimer("nextTurn", 0.72, () => {
          if (this.screen !== "battle") return;
          const nextOwner = wasPenaltyShot
            ? this.getNextAliveTeam(this.battle.questionOwnerTeam)
            : this.config.stealRule === "pass_back"
            ? this.getNextAliveTeam(shooterTeam)
            : this.getNextAliveTeam(this.battle.questionOwnerTeam);
          this.loadNextQuestion(nextOwner);
        });
      }
    }

    toggleInspectFinalBoard(inspecting) {
      this.inspectingFinalBoard = Boolean(inspecting);
      this.emit("victory_inspect");
    }

    _scheduleTimer(key, delaySec, callback) {
      this.battle.pendingTimers.push({
        key,
        remaining: delaySec,
        callback
      });
    }

    _clearTimers() {
      this.battle.pendingTimers = [];
    }

    stepSimulation(dt) {
      this.simTime += dt;

      // Placement timer countdown
      if (this.screen === "placement" && this.subPhase === "placing") {
        this.placement.timeLeft = Math.max(0, this.placement.timeLeft - dt);
        const ceilSec = Math.ceil(this.placement.timeLeft);
        if (ceilSec !== this.placement.lastTickSec) {
          this.placement.lastTickSec = ceilSec;
          if (ceilSec > 0 && ceilSec <= 10) {
            global.NavalAudio.playTick(ceilSec <= 5);
          }
          this.emit("placement_tick");
        }
        if (this.placement.timeLeft <= 0) {
          this.handlePlacementTimeout();
        }
      }

      // Per-question answer countdown (active during question & steal_question)
      if (
        this.screen === "battle" &&
        (this.subPhase === "question" || this.subPhase === "steal_question") &&
        this.battle.questionTimeLeft !== null
      ) {
        this.battle.questionTimeLeft = Math.max(0, this.battle.questionTimeLeft - dt);
        const ceilSec = Math.ceil(this.battle.questionTimeLeft);
        if (ceilSec !== this.battle.lastQuestionTickSec) {
          this.battle.lastQuestionTickSec = ceilSec;
          if (ceilSec > 0 && ceilSec <= 5) {
            global.NavalAudio.playTick(ceilSec <= 3);
          }
          this.emit("question_tick");
        }
        if (this.battle.questionTimeLeft <= 0) {
          this.handleQuestionTimeout();
        }
      }

      // Battle match timer countdown (when timed 1-period mode is active)
      if (this.screen === "battle" && this.battle.matchTimeLeft !== null) {
        this.battle.matchTimeLeft = Math.max(0, this.battle.matchTimeLeft - dt);
        const ceilSec = Math.ceil(this.battle.matchTimeLeft);
        if (ceilSec !== this.battle.lastMatchTickSec) {
          this.battle.lastMatchTickSec = ceilSec;
          this.emit("match_tick");
        }
        if (this.battle.matchTimeLeft <= 0) {
          this.finishBattleByTime();
          return;
        }
      }

      // Battle timers
      if (this.battle.pendingTimers.length > 0) {
        const ready = [];
        const keep = [];
        for (const t of this.battle.pendingTimers) {
          t.remaining -= dt;
          if (t.remaining <= 0) ready.push(t);
          else keep.push(t);
        }
        this.battle.pendingTimers = keep;
        ready.forEach((t) => t.callback());
      }
    }

    finishBattleByTime() {
      if (this.screen !== "battle") return;
      this._clearTimers();
      const scoreOf = (idx) => {
        const t = this.teams[idx];
        if (!t) return -1;
        const aliveScore = t.eliminated ? 0 : 100000;
        const totalCells = t.ships.reduce((s, sh) => s + sh.length, 0);
        const hitsTaken = t.ships.reduce((s, sh) => s + sh.hits, 0);
        const intactCells = totalCells - hitsTaken;
        const aliveShips = t.ships.filter((s) => !s.sunk).length;
        return aliveScore + intactCells * 100 + aliveShips * 20 + t.hitsLanded;
      };
      const active = this.getActiveTeamIndices();
      let bestTeam = active[0];
      let bestScore = scoreOf(bestTeam);
      for (let i = 1; i < active.length; i++) {
        const sc = scoreOf(active[i]);
        if (sc > bestScore) {
          bestScore = sc;
          bestTeam = active[i];
        }
      }
      this.winner = bestTeam;
      this.winReason = "time_up";
      this.screen = "victory";
      this.subPhase = "victory";
      global.NavalAudio.playVictory();
      this.emit("victory");
    }

    toTextState() {
      const summarizeTeam = (t) => {
        if (!t) return null;
        return {
          index: t.index,
          name: t.name,
          eliminated: Boolean(t.eliminated),
          shipsAlive: t.ships.filter((s) => !s.sunk).length,
          shipsTotal: t.ships.length,
          placedCount: t.ships.filter((s) => s.placed).length,
          shotsFired: t.shotsFired,
          hitsLanded: t.hitsLanded,
          questionsCorrect: t.questionsCorrect,
          stealsWon: t.stealsWon,
          hopeStarsLeft: t.hopeStarsLeft,
          hopeStarArmed: t.hopeStarArmed,
          sunkShips: t.ships.filter((s) => s.sunk).map((s) => ({ id: s.id, name: s.name, cells: s.cells }))
        };
      };

      return JSON.stringify({
        screen: this.screen,
        subPhase: this.subPhase,
        simTime: Number(this.simTime.toFixed(2)),
        config: {
          teamCount: this.getTeamCount(),
          team1Name: this.config.team1Name,
          team2Name: this.config.team2Name,
          team3Name: this.config.team3Name,
          team4Name: this.config.team4Name,
          gridSize: this.config.gridSize,
          placementSeconds: this.config.placementSeconds,
          questionSeconds: this.config.questionSeconds,
          fleetCount: this.getFleetKeys().length,
          hopeStarsPerTeam: this.config.hopeStarsPerTeam,
          shotMode: this.config.shotMode,
          matchMinutes: this.config.matchMinutes
        },
        aliveTeams: this.getAliveTeamIndices(),
        placement:
          this.screen === "placement"
            ? {
                teamIndex: this.placement.teamIndex,
                timeLeft: Number(this.placement.timeLeft.toFixed(1)),
                selectedShipId: this.placement.selectedShipId,
                orientation: this.placement.orientation,
                placedCount: this.teams[this.placement.teamIndex]?.ships.filter((s) => s.placed).length || 0
              }
            : null,
        battle:
          this.screen === "battle" || this.screen === "victory"
            ? {
                questionOwnerTeam: this.battle.questionOwnerTeam,
                answeringTeam: this.battle.answeringTeam,
                shooterTeam: this.battle.shooterTeam,
                hopeStarActive: this.battle.hopeStarActive,
                ammoType: this.battle.ammoType,
                penaltyShotsLeft: this.battle.penaltyShotsLeft,
                questionTimeLeft: this.battle.questionTimeLeft !== null ? Number(this.battle.questionTimeLeft.toFixed(1)) : null,
                timedOut: Boolean(this.battle.timedOut),
                matchTimeLeft: this.battle.matchTimeLeft !== null ? Number(this.battle.matchTimeLeft.toFixed(1)) : null,
                hitStreak: this.battle.hitStreak,
                roundNumber: this.battle.roundNumber,
                currentQuestion: this.battle.currentQuestion
                  ? {
                      id: this.battle.currentQuestion.id,
                      type: this.battle.currentQuestion.type,
                      prompt: this.battle.currentQuestion.prompt,
                      options: this.battle.currentQuestion.options,
                      disabledIndices: this.battle.disabledIndices
                    }
                  : null
              }
            : null,
        team1: summarizeTeam(this.teams[1]),
        team2: summarizeTeam(this.teams[2]),
        team3: summarizeTeam(this.teams[3]),
        team4: summarizeTeam(this.teams[4]),
        winner: this.winner,
        winReason: this.winReason,
        canvasLayout: this.lastLayoutMetrics
      });
    }
  }

  global.TEAM_META = TEAM_META;
  global.SHIP_CATALOG = SHIP_CATALOG;
  global.FLEET_PRESETS = FLEET_PRESETS;
  global.SHOT_PATTERNS = SHOT_PATTERNS;
  global.GameEngine = new GameEngine();
})(window);
