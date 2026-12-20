
import express from "express";
import cors from "cors";
import http from "http";
import { Server } from "socket.io";

const app = express();
const httpServer = http.createServer(app);

app.use(cors());
app.use(express.json());

const io = new Server(httpServer, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"]
  }
});

const rooms = new Map();

const MATCH_DURATION = 60;
const PLAYER_DISTANCE = 1.5;
const PUSHBACK_GAP = 0.03;
const SNOWBALL_DAMAGE = 25;
const SNOWBALL_SPEED = 10;
const SNOWBALL_LIFT = 5.5;
const GRAVITY = 12;
const SNOWBALL_RADIUS = 0.23;

function generateRoomCode() {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;

  do {
    code = "";
    for (let i = 0; i < 5; i++) {
      code += characters[Math.floor(Math.random() * characters.length)];
    }
  } while (rooms.has(code));

  return code;
}

function getRoomPlayers(room) {
  return Array.from(room.players.values()).map(player => ({
    id: player.id,
    username: player.username,
    x: player.x,
    z: player.z,
    rotation: player.rotation,
    health: player.health,
    score: player.score,
    eliminated: player.eliminated
  }));
}

function broadcastStats(roomCode, room) {
  io.to(roomCode).emit("playerStats", getRoomPlayers(room));
}

function clearRoomTimer(room) {
  if (room.timer) {
    clearInterval(room.timer);
    room.timer = null;
  }

  if (room.countdownTimer) {
    clearInterval(room.countdownTimer);
    room.countdownTimer = null;
  }
}

function finishMatch(roomCode, room, reason = "time") {
  if (room.status !== "playing") return;

  clearRoomTimer(room);
  clearPowerups(roomCode, room);
  room.status = "finished";

  const players = getRoomPlayers(room);
  const alive = players.filter(
    player => !player.eliminated && player.health > 0
  );

  let winner = null;

  if (reason === "elimination" && alive.length === 1) {
    winner = alive[0];
  } else if (alive.length > 0) {
    winner = [...alive].sort((a, b) => b.score - a.score)[0];
  } else if (players.length > 0) {
    winner = [...players].sort((a, b) => b.score - a.score)[0];
  }

  const tied = winner &&
    players.filter(p => !p.eliminated && p.score === winner.score);

  const isDraw = tied && tied.length > 1;

  io.to(roomCode).emit("matchEnded", {
    winnerId: isDraw ? null : winner?.id ?? null,
    winnerName: isDraw ? null : winner?.username ?? null,
    timeLeft: room.timeLeft,
    reason,
    players
  });

  console.log(`Match in ${roomCode} ended (${reason})`);
}

// POWER-UP FUNCTIONS: declared only once.

function spawnPowerup(roomCode, room) {
  if (room.status !== "playing" || room.powerups.size >= 3) return;

  const types = ["health", "rapid", "power"];
  const type = types[Math.floor(Math.random() * types.length)];

  const id = `pickup-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const pickup = {
    id,
    type,
    x: Math.round((Math.random() * 44 - 22) * 10) / 10,
    z: Math.round((Math.random() * 44 - 22) * 10) / 10
  };

  room.powerups.set(id, pickup);
  io.to(roomCode).emit("powerupSpawned", pickup);
}

function startPowerupSpawns(roomCode, room) {
  if (room.powerupTimer) {
    clearInterval(room.powerupTimer);
  }

  room.powerups.clear();
  spawnPowerup(roomCode, room);

  room.powerupTimer = setInterval(() => {
    spawnPowerup(roomCode, room);
  }, 9000);
}

function clearPowerups(roomCode, room) {
  if (room.powerupTimer) {
    clearInterval(room.powerupTimer);
  }

  room.powerupTimer = null;

  for (const id of room.powerups.keys()) {
    io.to(roomCode).emit("powerupRemoved", { id });
  }

  room.powerups.clear();
}

function startMatch(roomCode, room) {
  if (room.status !== "waiting" || room.players.size < 2) return;

  room.status = "countdown";
  room.timeLeft = MATCH_DURATION;

  let countdown = 3;

  io.to(roomCode).emit("matchCountdown", { countdown });

  room.countdownTimer = setInterval(() => {
    if (room.status !== "countdown" || room.players.size < 2) {
      clearRoomTimer(room);

      if (room.status === "countdown") {
        room.status = "waiting";

        io.to(roomCode).emit("matchState", {
          status: "waiting",
          timeLeft: MATCH_DURATION
        });
      }

      return;
    }

    countdown -= 1;

    if (countdown > 0) {
      io.to(roomCode).emit("matchCountdown", { countdown });
      return;
    }

    clearInterval(room.countdownTimer);
    room.countdownTimer = null;

    room.status = "playing";
    room.timeLeft = MATCH_DURATION;

    io.to(roomCode).emit("matchStarted", {
      timeLeft: room.timeLeft,
      duration: MATCH_DURATION
    });

    broadcastStats(roomCode, room);
    startPowerupSpawns(roomCode, room);

    room.timer = setInterval(() => {
      if (room.status !== "playing") {
        clearRoomTimer(room);
        return;
      }

      room.timeLeft = Math.max(0, room.timeLeft - 1);

      io.to(roomCode).emit("matchTimer", {
        timeLeft: room.timeLeft
      });

      const alive = [...room.players.values()].filter(
        player => !player.eliminated && player.health > 0
      );

      if (alive.length <= 1 && room.players.size >= 2) {
        finishMatch(roomCode, room, "elimination");
        return;
      }

      if (room.timeLeft <= 0) {
        finishMatch(roomCode, room, "time");
      }
    }, 1000);
  }, 1000);
}

function resetMatch(roomCode, room) {
  clearRoomTimer(room);
  clearPowerups(roomCode, room);

  for (const player of room.players.values()) {
    player.health = 100;
    player.score = 0;
    player.eliminated = false;
    player.lastThrowAt = 0;
    player.rapidUntil = 0;
    player.powerUntil = 0;
  }

  room.status = "waiting";
  room.timeLeft = MATCH_DURATION;

  const spawnPositions = [
    [0, 0],
    [3, 0],
    [-3, 0],
    [0, 3]
  ];

  let index = 0;

  for (const player of room.players.values()) {
    const [x, z] = spawnPositions[index] || [0, 0];

    player.x = x;
    player.z = z;
    player.rotation = 0;

    index++;
  }

  io.to(roomCode).emit("matchReset", {
    status: room.status,
    timeLeft: room.timeLeft
  });

  broadcastStats(roomCode, room);

  for (const player of room.players.values()) {
    io.to(roomCode).emit("playerMoved", {
      id: player.id,
      x: player.x,
      z: player.z,
      rotation: player.rotation
    });

    io.to(player.id).emit("playerPosition", {
      x: player.x,
      z: player.z
    });
  }

  if (room.players.size >= 2) {
    startMatch(roomCode, room);
  }
}

app.get("/", (req, res) => {
  res.send("Snowball Arena multiplayer server is running!");
});

io.on("connection", socket => {
  console.log("Player connected:", socket.id);

  socket.on("createRoom", ({ username } = {}) => {
    if (socket.data.roomCode) return;

    const roomCode = generateRoomCode();

    const player = {
      id: socket.id,
      username: String(username || "Player").slice(0, 16),
      x: 0,
      z: 0,
      rotation: 0,
      health: 100,
      score: 0,
      eliminated: false,
      lastThrowAt: 0,
      rapidUntil: 0,
      powerUntil: 0
    };

    const room = {
      players: new Map([[socket.id, player]]),
      status: "waiting",
      timeLeft: MATCH_DURATION,
      timer: null,
      countdownTimer: null,
      powerupTimer: null,
      powerups: new Map()
    };

    rooms.set(roomCode, room);

    socket.join(roomCode);
    socket.data.roomCode = roomCode;

    socket.emit("roomCreated", {
      roomCode,
      player,
      players: getRoomPlayers(room)
    });

    socket.emit("matchState", {
      status: room.status,
      timeLeft: room.timeLeft
    });

    broadcastStats(roomCode, room);
    console.log(`Room ${roomCode} created`);
  });

  socket.on("joinRoom", ({ username, roomCode } = {}) => {
    const code = String(roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!room) {
      socket.emit("roomError", "Room not found. Check the room code.");
      return;
    }

    if (room.players.size >= 4) {
      socket.emit("roomError", "This room is full.");
      return;
    }

    if (socket.data.roomCode) {
      socket.emit("roomError", "You are already in a room.");
      return;
    }

    if (room.status !== "waiting") {
      socket.emit(
        "roomError",
        "This match is already starting or in progress."
      );
      return;
    }

    const spawnPositions = [
      [0, 0],
      [3, 0],
      [-3, 0],
      [0, 3]
    ];

    const [spawnX, spawnZ] =
      spawnPositions[room.players.size] || [0, 0];

    const player = {
      id: socket.id,
      username: String(username || "Player").slice(0, 16),
      x: spawnX,
      z: spawnZ,
      rotation: 0,
      health: 100,
      score: 0,
      eliminated: false,
      lastThrowAt: 0,
      rapidUntil: 0,
      powerUntil: 0
    };

    room.players.set(socket.id, player);

    socket.join(code);
    socket.data.roomCode = code;

    socket.emit("roomJoined", {
      roomCode: code,
      player,
      players: getRoomPlayers(room)
    });

    socket.emit("matchState", {
      status: room.status,
      timeLeft: room.timeLeft
    });

    socket.to(code).emit("playerJoined", player);
    broadcastStats(code, room);

    console.log(`${player.username} joined room ${code}`);

    if (room.players.size >= 2) {
      startMatch(code, room);
    }
  });

  socket.on("playerMove", ({ x, z, rotation } = {}) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);

    if (!player || player.eliminated) return;

    if (
      !Number.isFinite(x) ||
      !Number.isFinite(z) ||
      !Number.isFinite(rotation)
    ) return;

    let nextX = Math.max(-29, Math.min(29, x));
    let nextZ = Math.max(-29, Math.min(29, z));

    for (const other of room.players.values()) {
      if (other.id === socket.id || other.eliminated) continue;

      let dx = nextX - other.x;
      let dz = nextZ - other.z;
      let distance = Math.sqrt(dx * dx + dz * dz);

      if (distance < PLAYER_DISTANCE) {
        if (distance < 0.0001) {
          const angle = socket.id < other.id ? 0 : Math.PI;
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          distance = 1;
        }

        const pushDistance =
          PLAYER_DISTANCE + PUSHBACK_GAP - distance;

        nextX += (dx / distance) * pushDistance;
        nextZ += (dz / distance) * pushDistance;

        nextX = Math.max(-29, Math.min(29, nextX));
        nextZ = Math.max(-29, Math.min(29, nextZ));
      }
    }

    player.x = nextX;
    player.z = nextZ;
    player.rotation = rotation;

    socket.emit("playerPosition", {
      x: player.x,
      z: player.z
    });

    socket.to(code).emit("playerMoved", {
      id: socket.id,
      x: player.x,
      z: player.z,
      rotation: player.rotation
    });
  });

  socket.on("throwSnowball", ({ direction, charge = 0 } = {}) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);

    if (!player || player.eliminated || room.status !== "playing") return;

    if (
      !direction ||
      !Number.isFinite(direction.x) ||
      !Number.isFinite(direction.z) ||
      (direction.y !== undefined && !Number.isFinite(direction.y))
    ) return;

    const now = Date.now();
    const chargeLevel = Math.max(
      0,
      Math.min(1, Number.isFinite(charge) ? charge : 0)
    );

    const cooldown = player.rapidUntil > now ? 220 : 550;

    if (now - player.lastThrowAt < cooldown) return;

    player.lastThrowAt = now;

    let dx = direction.x;
    let dy = Number.isFinite(direction.y) ? direction.y : 0;
    let dz = direction.z;

    const length = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (length < 0.001) return;

    dx /= length;
    dy /= length;
    dz /= length;

    const projectile = {
      id: `${socket.id}-${now}-${Math.random()
        .toString(36)
        .slice(2, 7)}`,
      ownerId: socket.id,
      x: player.x + dx * 0.9,
      y: 1.6,
      z: player.z + dz * 0.9,
      vx: dx * (SNOWBALL_SPEED + chargeLevel * 6),
      vy:
        dy * (SNOWBALL_SPEED + chargeLevel * 6) +
        SNOWBALL_LIFT * (1 - Math.abs(dy)),
      vz: dz * (SNOWBALL_SPEED + chargeLevel * 6),
      charge: chargeLevel,
      size: 1 + chargeLevel * 0.65,
      age: 0
    };

    io.to(code).emit("snowballSpawned", {
      id: projectile.id,
      ownerId: projectile.ownerId,
      x: projectile.x,
      y: projectile.y,
      z: projectile.z,
      size: projectile.size,
      charge: projectile.charge
    });

    const interval = setInterval(() => {
      const currentRoom = rooms.get(code);
      const shooter = currentRoom?.players.get(projectile.ownerId);

      if (
        !currentRoom ||
        !shooter ||
        currentRoom.status !== "playing"
      ) {
        clearInterval(interval);
        return;
      }

      const dt = 0.05;

      projectile.age += dt;
      projectile.x += projectile.vx * dt;
      projectile.y += projectile.vy * dt;
      projectile.z += projectile.vz * dt;
      projectile.vy -= GRAVITY * dt;

      let hitPlayer = null;

      for (const target of currentRoom.players.values()) {
        if (target.id === projectile.ownerId || target.eliminated) continue;

        const dxHit = projectile.x - target.x;
        const dzHit = projectile.z - target.z;

        const horizontalDistance = Math.sqrt(
          dxHit * dxHit + dzHit * dzHit
        );

        if (
          horizontalDistance < 0.95 &&
          projectile.y > 0.2 &&
          projectile.y < 2.9
        ) {
          hitPlayer = target;
          break;
        }
      }

      if (hitPlayer) {
        const baseDamage = Math.round(
          SNOWBALL_DAMAGE + projectile.charge * 25
        );

        const damage = shooter.powerUntil > Date.now()
          ? baseDamage * 2
          : baseDamage;

        hitPlayer.health = Math.max(0, hitPlayer.health - damage);
        shooter.score += 1;

        io.to(code).emit("snowballImpact", {
          id: projectile.id,
          x: projectile.x,
          y: projectile.y,
          z: projectile.z,
          targetId: hitPlayer.id,
          shooterId: shooter.id
        });

        io.to(code).emit(
          "combatMessage",
          `${shooter.username} hit ${hitPlayer.username}!`
        );

        broadcastStats(code, currentRoom);

        if (hitPlayer.health <= 0) {
          hitPlayer.eliminated = true;

          io.to(code).emit("playerEliminated", {
            playerId: hitPlayer.id,
            username: hitPlayer.username,
            winnerId: shooter.id,
            winnerName: shooter.username
          });

          broadcastStats(code, currentRoom);

          const remaining = [...currentRoom.players.values()].filter(
            p => !p.eliminated && p.health > 0
          );

          if (
            remaining.length <= 1 &&
            currentRoom.players.size >= 2
          ) {
            finishMatch(code, currentRoom, "elimination");
          }
        }

        clearInterval(interval);
        return;
      }

      io.to(code).emit("snowballUpdated", {
        id: projectile.id,
        x: projectile.x,
        y: projectile.y,
        z: projectile.z
      });

      if (
        projectile.y <= SNOWBALL_RADIUS ||
        Math.abs(projectile.x) > 30 ||
        Math.abs(projectile.z) > 30 ||
        projectile.age > 4
      ) {
        io.to(code).emit("snowballImpact", {
          id: projectile.id,
          x: projectile.x,
          y: Math.max(projectile.y, 0.1),
          z: projectile.z
        });

        clearInterval(interval);
      }
    }, 50);
  });

  socket.on("collectPowerup", ({ id } = {}) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);
    const pickup = room?.powerups.get(id);

    if (
      !room ||
      room.status !== "playing" ||
      !player ||
      player.eliminated ||
      !pickup
    ) return;

    const dx = player.x - pickup.x;
    const dz = player.z - pickup.z;

    if (dx * dx + dz * dz > 2.2 * 2.2) return;

    room.powerups.delete(id);

    const now = Date.now();
    let label = "Power-up";

    if (pickup.type === "health") {
      player.health = Math.min(100, player.health + 35);
      label = "Health Boost (+35 HP)";
    } else if (pickup.type === "rapid") {
      player.rapidUntil = now + 8000;
      label = "Rapid Fire (8 seconds)";
    } else if (pickup.type === "power") {
      player.powerUntil = now + 8000;
      label = "Power Throw (8 seconds)";
    }

    io.to(code).emit("powerupRemoved", { id });

    io.to(code).emit("powerupCollected", {
      id,
      type: pickup.type,
      label,
      playerId: player.id,
      username: player.username
    });

    broadcastStats(code, room);
  });

  socket.on("playAgain", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);

    if (!room || room.status !== "finished") return;

    resetMatch(code, room);
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);

    if (room) {
      room.players.delete(socket.id);

      socket.to(code).emit("playerLeft", socket.id);
      broadcastStats(code, room);

      if (room.players.size === 0) {
        clearRoomTimer(room);
        clearPowerups(code, room);
        rooms.delete(code);
      } else if (
        room.status === "countdown" &&
        room.players.size < 2
      ) {
        clearRoomTimer(room);
        room.status = "waiting";

        io.to(code).emit("matchState", {
          status: "waiting",
          timeLeft: MATCH_DURATION
        });
      } else if (room.status === "playing") {
        const alive = [...room.players.values()].filter(
          p => !p.eliminated && p.health > 0
        );

        if (alive.length <= 1 && room.players.size >= 2) {
          finishMatch(code, room, "elimination");
        }
      }
    }

    console.log("Player disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 3001;

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`Snowball Arena server running on port ${PORT}`);
});
