import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { io } from "socket.io-client";
import "./App.css";

function App() {
  const mountRef = useRef(null);
  const socketRef = useRef(null);
  const sceneRef = useRef(null);
  const playerTemplateRef = useRef(null);
  const localPlayerRef = useRef(null);
  const remotePlayersRef = useRef(new Map());
  const roomCodeRef = useRef("");

  const [username, setUsername] = useState("");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [connectionMessage, setConnectionMessage] = useState("Create a room or join a friend's room.");
  const [connected, setConnected] = useState(false);
  const [playerCount, setPlayerCount] = useState(1);
  const [playerStats, setPlayerStats] = useState([]);
  const [combatMessage, setCombatMessage] = useState("");
  const [eventFeed, setEventFeed] = useState([]);
  const [eliminationMessage, setEliminationMessage] = useState("");
  const [matchStatus, setMatchStatus] = useState("waiting");
  const [matchTime, setMatchTime] = useState(60);
  const [countdownValue, setCountdownValue] = useState(3);
  const [matchResult, setMatchResult] = useState(null);
  const combatRef = useRef(null);
  const connectedRef = useRef(false);
  const audioContextRef = useRef(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [sfxVolume, setSfxVolume] = useState(70);
  const [ambienceVolume, setAmbienceVolume] = useState(18);
  const [audioSettingsOpen, setAudioSettingsOpen] = useState(false);
  const ambientSourceRef = useRef(null);
  const ambientGainRef = useRef(null);
  const [chargeAmount, setChargeAmount] = useState(0);
  const [isCharging, setIsCharging] = useState(false);
  const [hitFeedback, setHitFeedback] = useState(false);
  const [killStreak, setKillStreak] = useState(0);
  const [activePowerups, setActivePowerups] = useState({});
  const [powerupNow, setPowerupNow] = useState(Date.now());
  const [streakAnnouncement, setStreakAnnouncement] = useState("");
  const streakTimerRef = useRef(null);
  const hitFeedbackTimerRef = useRef(null);

  useEffect(() => { connectedRef.current = connected; }, [connected]);

  useEffect(() => {
    const timer = window.setInterval(() => setPowerupNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);

  // Lightweight arcade-style sound effects generated with Web Audio (no audio files).
  function playGameSound(type) {
    if (!soundEnabled) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioContextClass();
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") ctx.resume();
      const now = ctx.currentTime;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.connect(gain);
      gain.connect(ctx.destination);

      const sounds = {
        throw: { start: 620, end: 260, duration: 0.11, volume: 0.055, wave: "triangle" },
        impact: { start: 190, end: 85, duration: 0.16, volume: 0.075, wave: "sine" },
        start: { start: 440, end: 740, duration: 0.24, volume: 0.06, wave: "triangle" },
        eliminate: { start: 520, end: 180, duration: 0.32, volume: 0.07, wave: "sawtooth" },
        win: { start: 520, end: 880, duration: 0.38, volume: 0.065, wave: "triangle" },
        lose: { start: 300, end: 110, duration: 0.38, volume: 0.06, wave: "sine" }
      };
      const sound = sounds[type];
      if (!sound) return;
      oscillator.type = sound.wave;
      oscillator.frequency.setValueAtTime(sound.start, now);
      oscillator.frequency.exponentialRampToValueAtTime(sound.end, now + sound.duration);
      gain.gain.setValueAtTime(sound.volume * (sfxVolume / 70), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + sound.duration);
      oscillator.start(now);
      oscillator.stop(now + sound.duration + 0.015);
    } catch (error) {
      // Audio is optional; never interrupt gameplay if the browser blocks it.
    }
  }

  function startAmbientSound() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioContextRef.current) audioContextRef.current = new AudioContextClass();
      const ctx = audioContextRef.current;
      if (ctx.state === "suspended") ctx.resume();
      if (!ambientSourceRef.current) {
        const bufferSize = 2 * ctx.sampleRate;
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) channel[i] = (Math.random() * 2 - 1) * 0.22;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 420;
        const gain = ctx.createGain();
        gain.gain.value = ambienceVolume / 100 * 0.12;
        source.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        source.start();
        ambientSourceRef.current = source;
        ambientGainRef.current = gain;
      }
      if (ambientGainRef.current) {
        ambientGainRef.current.gain.setTargetAtTime(ambienceVolume / 100 * 0.12, ctx.currentTime, 0.15);
      }
    } catch (error) {
      // Ambient audio is optional and must never interrupt gameplay.
    }
  }

  useEffect(() => {
    if (ambientGainRef.current && audioContextRef.current) {
      ambientGainRef.current.gain.setTargetAtTime(ambienceVolume / 100 * 0.12, audioContextRef.current.currentTime, 0.15);
    }
  }, [ambienceVolume]);

  useEffect(() => {
    return () => {
      try { ambientSourceRef.current?.stop(); } catch (error) {}
      ambientSourceRef.current = null;
      ambientGainRef.current = null;
      if (audioContextRef.current && audioContextRef.current.state !== "closed") audioContextRef.current.close();
    };
  }, []);

  function createPlayerNameTag(name, health = 100) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 160;
    const context = canvas.getContext("2d");

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgba(8, 24, 43, 0.86)";
    context.beginPath();
    context.roundRect(18, 8, 476, 144, 24);
    context.fill();
    context.strokeStyle = "rgba(190, 230, 255, 0.9)";
    context.lineWidth = 5;
    context.stroke();

    context.font = "bold 42px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#ffffff";
    context.fillText(String(name || "Player").slice(0, 16), 256, 48);

    context.fillStyle = "rgba(0,0,0,0.65)";
    context.beginPath();
    context.roundRect(72, 91, 368, 30, 15);
    context.fill();

    const hp = Math.max(0, Math.min(100, Number(health) || 0));
    context.fillStyle = hp > 60 ? "#39df82" : hp > 25 ? "#ffc247" : "#ff555d";
    context.beginPath();
    context.roundRect(72, 91, 368 * hp / 100, 30, 15);
    context.fill();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(0, 3.35, 0);
    sprite.scale.set(3.2, 1, 1);
    sprite.renderOrder = 10;
    sprite.userData.nameTagCanvas = canvas;
    return sprite;
  }

  function updatePlayerNameTag(remote, data) {
    const tag = remote?.userData?.nameTag;
    if (!tag) return;
    const canvas = tag.userData.nameTagCanvas;
    const context = canvas?.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "rgba(8, 24, 43, 0.86)";
    context.beginPath();
    context.roundRect(18, 8, 476, 144, 24);
    context.fill();
    context.strokeStyle = "rgba(190, 230, 255, 0.9)";
    context.lineWidth = 5;
    context.stroke();
    context.font = "bold 42px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#ffffff";
    context.fillText(String(data.username || "Player").slice(0, 16), 256, 48);
    context.fillStyle = "rgba(0,0,0,0.65)";
    context.beginPath();
    context.roundRect(72, 91, 368, 30, 15);
    context.fill();
    const hp = Math.max(0, Math.min(100, Number(data.health) || 0));
    context.fillStyle = hp > 60 ? "#39df82" : hp > 25 ? "#ffc247" : "#ff555d";
    context.beginPath();
    context.roundRect(72, 91, 368 * hp / 100, 30, 15);
    context.fill();
    tag.material.map.needsUpdate = true;
    tag.visible = !data.eliminated;
  }

  function addRemotePlayer(data) {
    if (!sceneRef.current || !playerTemplateRef.current || !data?.id) return;
    if (remotePlayersRef.current.has(data.id)) return;

    const remote = playerTemplateRef.current.clone(true);
    remote.position.set(data.x || 0, 0, data.z || 0);
    remote.rotation.y = data.rotation || 0;
    const nameTag = createPlayerNameTag(data.username, data.health ?? 100);
    remote.add(nameTag);
    remote.userData.nameTag = nameTag;
    sceneRef.current.add(remote);
    remotePlayersRef.current.set(data.id, remote);
    setPlayerCount(remotePlayersRef.current.size + 1);
  }

  function removeRemotePlayer(id) {
    const remote = remotePlayersRef.current.get(id);
    if (!remote) return;

    sceneRef.current?.remove(remote);
    remotePlayersRef.current.delete(id);
    setPlayerCount(remotePlayersRef.current.size + 1);
  }

  function connectToRoom(action) {
    const cleanName = username.trim().slice(0, 16);

    if (!cleanName) {
      setConnectionMessage("Please enter a username first.");
      return;
    }

    let socket = socketRef.current;

    if (!socket) {
      socket = io("http://localhost:3001");
      socketRef.current = socket;

      socket.on("connect", () => {
        setConnectionMessage("Connected to game server. Joining room...");
        if (action.type === "create") {
          socket.emit("createRoom", { username: cleanName });
        } else {
          socket.emit("joinRoom", { username: cleanName, roomCode: action.code });
        }
      });

      socket.on("connect_error", () => {
        setConnectionMessage("Could not connect. Make sure the backend server is running.");
      });

      socket.on("roomCreated", (data) => {
        setRoomCode(data.roomCode);
        roomCodeRef.current = data.roomCode;
        if (localPlayerRef.current && data.player) {
          localPlayerRef.current.position.set(data.player.x, 0, data.player.z);
        }
        setRoomCodeInput(data.roomCode);
        setConnected(true);
        setMatchStatus("waiting");
        setMatchTime(60);
        setMatchResult(null);
        setConnectionMessage("Room created! Share the code with your friends.");
        (data.players || []).forEach((p) => {
          if (p.id !== socket.id) addRemotePlayer(p);
        });
      });

      socket.on("roomJoined", (data) => {
        setRoomCode(data.roomCode);
        roomCodeRef.current = data.roomCode;
        if (localPlayerRef.current && data.player) {
          localPlayerRef.current.position.set(data.player.x, 0, data.player.z);
        }
        setConnected(true);
        setMatchStatus("waiting");
        setMatchTime(60);
        setMatchResult(null);
        setConnectionMessage("You joined the arena!");
        (data.players || []).forEach((p) => {
          if (p.id !== socket.id) addRemotePlayer(p);
        });
      });

      socket.on("playerJoined", (data) => {
        addRemotePlayer(data);
        setConnectionMessage(`${data.username} joined the arena.`);
      });

      socket.on("playerMoved", (data) => {
        const remote = remotePlayersRef.current.get(data.id);
        if (remote) {
          remote.position.set(data.x, 0, data.z);
          remote.rotation.y = data.rotation;
        }
      });

      socket.on("playerPosition", (data) => {
        const localPlayer = localPlayerRef.current;
        if (localPlayer && Number.isFinite(data.x) && Number.isFinite(data.z)) {
          localPlayer.position.set(data.x, 0, data.z);
        }
      });

      socket.on("playerLeft", (id) => removeRemotePlayer(id));

      socket.on("playerStats", (players) => {
        setPlayerStats(players || []);
        (players || []).forEach((player) => {
          if (player.id === socket.id) return;
          const remote = remotePlayersRef.current.get(player.id);
          if (remote) updatePlayerNameTag(remote, player);
        });
        const local = (players || []).find((p) => p.id === socket.id);
        if (local?.eliminated) {
          setEliminationMessage("You have been eliminated!");
        }
      });

      socket.on("matchState", (data) => {
        setMatchStatus(data.status || "waiting");
        setMatchTime(Number.isFinite(data.timeLeft) ? data.timeLeft : 60);
      });

      socket.on("matchCountdown", (data) => {
        setMatchStatus("countdown");
        setCountdownValue(data.countdown ?? 3);
        setCombatMessage("Get ready! The match is about to begin.");
      });

      socket.on("matchStarted", (data) => {
        playGameSound("start");
        setMatchStatus("playing");
        setCountdownValue(0);
        setMatchTime(data.timeLeft ?? 60);
        setMatchResult(null);
        setEventFeed([]);
        setEliminationMessage("");
        setKillStreak(0);
        setStreakAnnouncement("");
        setCombatMessage("MATCH STARTED! Good luck!");
      });

      socket.on("matchTimer", (data) => {
        setMatchTime(data.timeLeft);
      });

      socket.on("matchEnded", (data) => {
        const localWon = data.winnerId === socket.id;
        playGameSound(localWon ? "win" : "lose");
        setMatchStatus("finished");
        setMatchTime(data.timeLeft ?? 0);
        setMatchResult(data);
      });

      socket.on("matchReset", (data) => {
        setMatchStatus(data.status || "waiting");
        setMatchTime(data.timeLeft ?? 60);
        setCountdownValue(3);
        setMatchResult(null);
        setEventFeed([]);
        setEliminationMessage("");
        setKillStreak(0);
        setActivePowerups({});
        setStreakAnnouncement("");
        setCombatMessage("New match! Get ready!");
      });

      socket.on("powerupSpawned", (data) => {
        combatRef.current?.powerupSpawn(data);
      });

      socket.on("powerupRemoved", (data) => {
        combatRef.current?.powerupRemove(data.id);
      });

      socket.on("powerupCollected", (data) => {
        combatRef.current?.powerupRemove(data.id);
        const message = data.playerId === socket.id
          ? `You collected ${data.label}!`
          : `${data.username} collected ${data.label}!`;
        setCombatMessage(message);
        setEventFeed((feed) => [
          { id: `${Date.now()}-${Math.random()}`, text: `✨ ${message}`, kind: "hit" },
          ...feed
        ].slice(0, 5));
        if (data.playerId === socket.id && data.type !== "health") {
          const duration = 8000;
          setActivePowerups((current) => ({ ...current, [data.type]: Date.now() + duration }));
          window.setTimeout(() => setCombatMessage(""), 2600);
        }
      });

      socket.on("snowballSpawned", (data) => {
        combatRef.current?.spawn(data);
      });

      socket.on("snowballUpdated", (data) => {
        combatRef.current?.update(data);
      });

      socket.on("snowballImpact", (data) => {
        playGameSound("impact");
        combatRef.current?.impact(data);
        if (data.targetId === socket.id) {
          setHitFeedback(true);
          if (hitFeedbackTimerRef.current) {
            window.clearTimeout(hitFeedbackTimerRef.current);
          }
          hitFeedbackTimerRef.current = window.setTimeout(() => {
            setHitFeedback(false);
            hitFeedbackTimerRef.current = null;
          }, 420);
        }
      });

      socket.on("combatMessage", (message) => {
        setCombatMessage(message);
        setEventFeed((feed) => [
          { id: `${Date.now()}-${Math.random()}`, text: message, kind: "hit" },
          ...feed
        ].slice(0, 5));
        window.setTimeout(() => setCombatMessage(""), 2200);
      });

      socket.on("playerEliminated", (data) => {
        playGameSound("eliminate");
        const message = data.playerId === socket.id
          ? "You have been eliminated!"
          : `${data.username} has been eliminated!`;
        setEliminationMessage(message);
        setEventFeed((feed) => [
          { id: `${Date.now()}-${Math.random()}`, text: `☠ ${message}`, kind: "elimination" },
          ...feed
        ].slice(0, 5));

        if (data.winnerId === socket.id && data.playerId !== socket.id) {
          setKillStreak((previous) => {
            const next = previous + 1;
            const announcement = next >= 5 ? `${next} KILL STREAK! UNSTOPPABLE!`
              : next >= 3 ? `${next} KILL STREAK! ON FIRE!`
              : next === 2 ? "DOUBLE ELIMINATION!"
              : "FIRST ELIMINATION!";
            setStreakAnnouncement(announcement);
            if (streakTimerRef.current) window.clearTimeout(streakTimerRef.current);
            streakTimerRef.current = window.setTimeout(() => setStreakAnnouncement(""), 2400);
            return next;
          });
        }

        if (data.playerId === socket.id) {
          setKillStreak(0);
          setStreakAnnouncement("");
        }
      });

      socket.on("roomError", (message) => {
        setConnectionMessage(message);
      });

      socket.on("disconnect", () => {
        setConnected(false);
        roomCodeRef.current = "";
        setConnectionMessage("Disconnected from game server.");
      });
    } else if (socket.connected) {
      if (action.type === "create") {
        socket.emit("createRoom", { username: cleanName });
      } else {
        socket.emit("joinRoom", { username: cleanName, roomCode: action.code });
      }
    } else {
      setConnectionMessage("Connecting to the game server...");
    }
  }

  function requestPlayAgain() {
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit("playAgain");
    }
  }

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // =====================================
    // SCENE
    // =====================================

    const scene = new THREE.Scene();
    sceneRef.current = scene;
    scene.background = new THREE.Color(0x9bcce9);
    scene.fog = new THREE.Fog(0xc7e2f3, 55, 145);

    const camera = new THREE.PerspectiveCamera(
      65,
      container.clientWidth / container.clientHeight,
      0.1,
      300
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });

    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    container.appendChild(renderer.domElement);

    // =====================================
    // LIGHTING
    // =====================================

    scene.add(
      new THREE.HemisphereLight(0xe8f7ff, 0x718ba0, 2.2)
    );

    const sunlight = new THREE.DirectionalLight(0xfff4df, 2.5);
    sunlight.position.set(-20, 35, 22);
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(2048, 2048);
    sunlight.shadow.camera.left = -45;
    sunlight.shadow.camera.right = 45;
    sunlight.shadow.camera.top = 45;
    sunlight.shadow.camera.bottom = -45;
    sunlight.shadow.bias = -0.0005;
    scene.add(sunlight);

    const fillLight = new THREE.DirectionalLight(0x9bd9ff, 0.8);
    fillLight.position.set(20, 12, -20);
    scene.add(fillLight);

    // =====================================
    // MATERIALS
    // =====================================

    const mat = (color, roughness = 0.9, metalness = 0) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
      });

    const snowMat = mat(0xf3f9ff, 1);
    const iceMat = mat(0x91c7e4, 0.3, 0.08);
    const woodMat = mat(0x80502f);
    const darkWoodMat = mat(0x49302b);
    const pineMat = mat(0x155a40, 1);
    const pineSnowMat = mat(0xe8f4fa);
    const stoneMat = mat(0x8299a9);

    // =====================================
    // SNOW GROUND
    // =====================================

    const textureCanvas = document.createElement("canvas");
    textureCanvas.width = 512;
    textureCanvas.height = 512;

    const ctx = textureCanvas.getContext("2d");
    ctx.fillStyle = "#f0f8ff";
    ctx.fillRect(0, 0, 512, 512);

    for (let i = 0; i < 18000; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const r = Math.random() * 1.8;

      ctx.fillStyle = `rgba(180,210,240,${Math.random() * 0.18})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const snowTexture = new THREE.CanvasTexture(textureCanvas);
    snowTexture.wrapS = THREE.RepeatWrapping;
    snowTexture.wrapT = THREE.RepeatWrapping;
    snowTexture.repeat.set(10, 10);
    snowTexture.colorSpace = THREE.SRGBColorSpace;

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(150, 150),
      new THREE.MeshStandardMaterial({
        map: snowTexture,
        color: 0xffffff,
        roughness: 1,
      })
    );

    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.08;
    ground.receiveShadow = true;
    scene.add(ground);

    // =====================================
    // SNOW PILES
    // =====================================

    function createSnowPile(x, z, scale) {
      const pile = new THREE.Mesh(
        new THREE.SphereGeometry(1, 12, 8),
        snowMat
      );

      pile.position.set(x, 0.02, z);
      pile.scale.set(scale * 1.5, scale * 0.35, scale);
      pile.receiveShadow = true;
      scene.add(pile);
    }

    [
      [-12, 8, 2],
      [12, -10, 2.2],
      [10, 10, 1.5],
      [-13, -14, 1.8],
      [3, 15, 1.3],
      [14, 3, 1.1],
      [-15, -2, 1.4],
      [0, -24, 2],
      [24, 0, 2],
      [-24, 0, 2],
      [0, 24, 2],
    ].forEach(([x, z, s]) => createSnowPile(x, z, s));

    // =====================================
    // MOUNTAINS
    // =====================================

    function createMountain(x, z, height, radius) {
      const group = new THREE.Group();

      const mountain = new THREE.Mesh(
        new THREE.ConeGeometry(radius, height, 7),
        mat(0x718fa7)
      );

      mountain.position.y = height / 2 - 1;
      mountain.castShadow = true;
      group.add(mountain);

      const peak = new THREE.Mesh(
        new THREE.ConeGeometry(radius * 0.48, height * 0.48, 7),
        snowMat
      );

      peak.position.y = height * 0.72 - 1;
      group.add(peak);

      group.position.set(x, 0, z);
      scene.add(group);
    }

    for (let i = 0; i < 10; i++) {
      const angle = (i / 20) * Math.PI * 2;
      const distance = 83 + (i % 3) * 5;

      createMountain(
        Math.sin(angle) * distance,
        Math.cos(angle) * distance,
        20 + (i % 4) * 5,
        14 + (i % 3) * 3
      );
    }

    // =====================================
    // COLLISION REGISTRY
    // =====================================

    const solidObjects = [];

    function addSolid(x, z, halfX, halfZ, height = 5) {
      solidObjects.push({
        minX: x - halfX,
        maxX: x + halfX,
        minZ: z - halfZ,
        maxZ: z + halfZ,
        height,
      });
    }

    const playerRadius = 0.75;

    function collidesWithSolids(x, z) {
      return solidObjects.some((box) => {
        const closestX = THREE.MathUtils.clamp(
          x,
          box.minX,
          box.maxX
        );

        const closestZ = THREE.MathUtils.clamp(
          z,
          box.minZ,
          box.maxZ
        );

        const dx = x - closestX;
        const dz = z - closestZ;

        return dx * dx + dz * dz < playerRadius * playerRadius;
      });
    }

    // =====================================
    // PINE TREES
    // =====================================

    function createTree(x, z, scale = 1) {
      const tree = new THREE.Group();

      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.24, 1.3, 7),
        woodMat
      );

      trunk.position.y = 0.65;
      trunk.castShadow = true;
      tree.add(trunk);

      for (let i = 0; i < 4; i++) {
        const radius = 1.05 - i * 0.17;

        const leaves = new THREE.Mesh(
          new THREE.ConeGeometry(radius, 1.7, 7),
          pineMat
        );

        leaves.position.y = 1.35 + i * 0.62;
        leaves.castShadow = true;
        tree.add(leaves);

        const snowCap = new THREE.Mesh(
          new THREE.ConeGeometry(radius * 0.72, 0.65, 7),
          pineSnowMat
        );

        snowCap.position.y = 1.78 + i * 0.62;
        tree.add(snowCap);
      }

      tree.position.set(x, 0, z);
      tree.scale.setScalar(scale);
      scene.add(tree);

      addSolid(x, z, 0.5 * scale, 0.5 * scale, 5 * scale);
    }

    const treeLocations = [
      [-30, -30], [-20, -31], [-9, -31], [5, -31],
      [18, -31], [30, -30],
      [-31, -15], [-31, 0], [-31, 15],
      [31, -15], [31, 0], [31, 15],
      [-30, 30], [-18, 31], [-5, 31],
      [10, 31], [22, 31], [30, 30],
      [-27, -23], [27, 24],
    ];

    treeLocations.forEach(([x, z], i) => {
      createTree(x, z, 0.85 + (i % 3) * 0.12);
    });

    // =====================================
    // ARENA WALLS
    // =====================================

    function createWallBlock(x, z, rotation = 0) {
      const wall = new THREE.Group();

      const base = new THREE.Mesh(
        new THREE.BoxGeometry(5, 1.7, 1.5),
        iceMat
      );

      base.position.y = 0.85;
      base.castShadow = true;
      base.receiveShadow = true;
      wall.add(base);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(5.1, 0.2, 1.6),
        snowMat
      );

      cap.position.y = 1.8;
      wall.add(cap);

      wall.position.set(x, 0, z);
      wall.rotation.y = rotation;
      scene.add(wall);
    }

    for (let i = -6; i <= 6; i++) {
      createWallBlock(i * 5, -30);
      createWallBlock(i * 5, 30);
    }

    for (let i = -5; i <= 5; i++) {
      createWallBlock(-30, i * 5, Math.PI / 2);
      createWallBlock(30, i * 5, Math.PI / 2);
    }

    // =====================================
    // HOUSES
    // =====================================

    const windowMat = new THREE.MeshStandardMaterial({
      color: 0xffc66b,
      emissive: 0xff9d32,
      emissiveIntensity: 1.3,
    });

    const housePositions = [
      [-20, -19],
      [20, -19],
      [-20, 19],
      [20, 19],
    ];

    function createHouse(x, z, scale = 1, rotation = 0) {
      const house = new THREE.Group();

      const body = new THREE.Mesh(
        new THREE.BoxGeometry(6, 4, 5),
        woodMat
      );

      body.position.y = 2;
      body.castShadow = true;
      body.receiveShadow = true;
      house.add(body);

      // Roof
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(4.4, 3, 4),
        darkWoodMat
      );

      roof.position.y = 5.1;
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(1.1, 1, 0.85);
      roof.castShadow = true;
      house.add(roof);

      // Snowy roof cap
      const roofSnow = new THREE.Mesh(
        new THREE.ConeGeometry(4.05, 2.65, 4),
        snowMat
      );

      roofSnow.position.y = 5.25;
      roofSnow.rotation.y = Math.PI / 4;
      roofSnow.scale.set(1.1, 0.75, 0.85);
      house.add(roofSnow);

      // Door
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 2.3, 0.16),
        darkWoodMat
      );

      door.position.set(0, 1.15, -2.55);
      house.add(door);

      // Door knob
      const knob = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 8, 8),
        mat(0xe7b74d, 0.3, 0.5)
      );

      knob.position.set(0.35, 1.15, -2.66);
      house.add(knob);

      // Windows
      for (const side of [-1, 1]) {
        const windowFrame = new THREE.Mesh(
          new THREE.BoxGeometry(1.25, 1.25, 0.18),
          darkWoodMat
        );

        windowFrame.position.set(side * 1.85, 2.5, -2.58);
        house.add(windowFrame);

        const windowGlass = new THREE.Mesh(
          new THREE.BoxGeometry(0.95, 0.95, 0.2),
          windowMat
        );

        windowGlass.position.set(side * 1.85, 2.5, -2.68);
        house.add(windowGlass);

        const cross = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 1.05, 0.08),
          darkWoodMat
        );

        cross.position.set(side * 1.85, 2.5, -2.8);
        house.add(cross);
      }

      // Chimney
      const chimney = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 2.3, 0.8),
        darkWoodMat
      );

      chimney.position.set(1.8, 6, 0.5);
      house.add(chimney);

      const chimneyCap = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.2, 1),
        snowMat
      );

      chimneyCap.position.set(1.8, 7.2, 0.5);
      house.add(chimneyCap);

      house.position.set(x, 0, z);
      house.rotation.y = rotation;
      house.scale.setScalar(scale);

      scene.add(house);

      // House collision box
      addSolid(x, z, 3.8 * scale, 3.4 * scale, 8 * scale);

      // Warm light outside the house
      const light = new THREE.PointLight(0xffc36b, 1.2, 9);
      light.position.set(x, 2.5, z - 4);
      scene.add(light);
    }

    createHouse(-20, -19, 1, 0);
    createHouse(20, -19, 0.9, 0.2);
    createHouse(-20, 19, 0.85, Math.PI);
    createHouse(20, 19, 1, Math.PI);

    // =====================================
    // BARRELS
    // =====================================

    function createBarrel(x, z) {
      const barrel = new THREE.Group();

      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.55, 1.3, 12),
        woodMat
      );

      body.position.y = 0.65;
      body.castShadow = true;
      barrel.add(body);

      for (const y of [0.25, 1.05]) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.56, 0.06, 6, 12),
          mat(0x464a50, 0.4, 0.5)
        );

        ring.rotation.x = Math.PI / 2;
        ring.position.y = y;
        barrel.add(ring);
      }

      const snowTop = new THREE.Mesh(
        new THREE.CylinderGeometry(0.56, 0.56, 0.12, 12),
        snowMat
      );

      snowTop.position.y = 1.3;
      barrel.add(snowTop);

      barrel.position.set(x, 0, z);
      scene.add(barrel);

      addSolid(x, z, 0.65, 0.65, 1.5);
    }

    createBarrel(-12, -10);
    createBarrel(12, -8);
    createBarrel(-12, 12);
    createBarrel(12, 12);

    // =====================================
    // SNOWMEN
    // =====================================

    function createSnowman(x, z) {
      const snowman = new THREE.Group();

      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.7, 16, 12),
        snowMat
      );

      body.position.y = 0.7;
      body.castShadow = true;
      snowman.add(body);

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.48, 16, 12),
        snowMat
      );

      head.position.y = 1.7;
      snowman.add(head);

      // Eyes
      for (const side of [-1, 1]) {
        const eye = new THREE.Mesh(
          new THREE.SphereGeometry(0.065, 8, 8),
          mat(0x111111)
        );

        eye.position.set(side * 0.16, 1.8, -0.42);
        snowman.add(eye);
      }

      // Carrot nose
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.1, 0.55, 8),
        mat(0xff872b)
      );

      nose.rotation.x = -Math.PI / 2;
      nose.position.set(0, 1.68, -0.62);
      snowman.add(nose);

      // Hat
      const hat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.34, 0.55, 12),
        mat(0x293e65)
      );

      hat.position.y = 2.18;
      snowman.add(hat);

      // Buttons
      for (const y of [0.65, 0.95]) {
        const button = new THREE.Mesh(
          new THREE.SphereGeometry(0.07, 8, 8),
          mat(0x252525)
        );

        button.position.set(0, y, -0.68);
        snowman.add(button);
      }

      snowman.position.set(x, 0, z);
      scene.add(snowman);

      addSolid(x, z, 0.7, 0.7, 2.5);
    }

    createSnowman(5, 8);
    createSnowman(-10, 19);
    createSnowman(10, -18);

    // =====================================
    // ROCKS
    // =====================================

    function createRock(x, z, scale) {
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1, 0),
        stoneMat
      );

      rock.position.set(x, scale * 0.35, z);
      rock.scale.set(scale, scale * 0.7, scale * 0.8);
      rock.rotation.y = Math.random() * 3;
      rock.castShadow = true;
      scene.add(rock);

      const snowTop = new THREE.Mesh(
        new THREE.SphereGeometry(0.75, 8, 6),
        snowMat
      );

      snowTop.position.set(x, scale * 0.9, z);
      snowTop.scale.set(scale * 0.9, 0.25, scale * 0.8);
      scene.add(snowTop);

      addSolid(x, z, scale, scale, scale * 1.5);
    }

    createRock(-12, 5, 1.3);
    createRock(10, 7, 1);
    createRock(5, -13, 1.2);
    createRock(-12, -13, 0.9);

    // =====================================
    // WOODEN BARRICADES
    // =====================================

    function createBarricade(x, z, rotation = 0) {
      const barricade = new THREE.Group();

      const lower = new THREE.Mesh(
        new THREE.BoxGeometry(3.8, 0.5, 0.3),
        woodMat
      );

      lower.position.y = 0.6;
      barricade.add(lower);

      const upper = new THREE.Mesh(
        new THREE.BoxGeometry(3.8, 0.5, 0.3),
        woodMat
      );

      upper.position.y = 1.35;
      barricade.add(upper);

      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.3, 2, 0.4),
          darkWoodMat
        );

        post.position.set(side * 1.65, 0.9, 0);
        barricade.add(post);
      }

      barricade.position.set(x, 0, z);
      barricade.rotation.y = rotation;
      scene.add(barricade);

      addSolid(x, z, rotation === 0 ? 2 : 0.5, rotation === 0 ? 0.5 : 2, 2);
    }

    createBarricade(-9, 0);
    createBarricade(9, 0);
    createBarricade(0, -12, Math.PI / 2);
    createBarricade(0, 13, Math.PI / 2);

    // =====================================
    // LANTERNS
    // =====================================

    function createLantern(x, z) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.12, 2.8, 8),
        darkWoodMat
      );

      post.position.set(x, 1.4, z);
      post.castShadow = true;
      scene.add(post);

      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.55, 0.48),
        windowMat
      );

      lamp.position.set(x, 2.95, z);
      scene.add(lamp);

      const light = new THREE.PointLight(0xffc36b, 1.5, 9);
      light.position.set(x, 3, z);
      scene.add(light);
    }

    createLantern(-8, -17);
    createLantern(8, -17);
    createLantern(-8, 17);
    createLantern(8, 17);

    // =====================================
    // DETAILED PLAYER CHARACTER
    // =====================================

    const player = new THREE.Group();

    const character = new THREE.Group();
    player.add(character);

    const skinMat = mat(0xffc99b);
    const blueMat = mat(0x2378e8);
    const blueDarkMat = mat(0x174f9e);
    const redMat = mat(0xd93645);
    const darkRedMat = mat(0x982a37);
    const blackMat = mat(0x17202b);
    const gloveMat = mat(0x263c58);
    const bootMat = mat(0x28374b);
    const orangeMat = mat(0xff8c28);

    // Helper for rounded character parts
    function capsule(parent, radius, length, material, position) {
      const mesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(radius, length, 5, 10),
        material
      );

      mesh.position.set(...position);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    }

    // Jacket body
    const jacket = capsule(
      character,
      0.57,
      0.85,
      blueMat,
      [0, 1.1, 0]
    );

    jacket.scale.set(1.12, 1, 0.85);

    // Jacket front zipper
    const zipper = new THREE.Mesh(
      new THREE.BoxGeometry(0.045, 1.2, 0.04),
      mat(0xe4edf5, 0.4)
    );

    zipper.position.set(0, 1.13, -0.49);
    character.add(zipper);

    // Jacket pockets
    for (const side of [-1, 1]) {
      const pocket = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.32, 0.07),
        blueDarkMat
      );

      pocket.position.set(side * 0.3, 0.78, -0.49);
      character.add(pocket);
    }

    // Jacket buttons
    for (const y of [1.45, 1.12, 0.8]) {
      const button = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 8, 8),
        mat(0xd9ecfa, 0.3, 0.2)
      );

      button.position.set(0, y, -0.52);
      character.add(button);
    }

    // Scarf around neck
    const scarf = new THREE.Mesh(
      new THREE.TorusGeometry(0.34, 0.14, 10, 20),
      redMat
    );

    scarf.position.set(0, 1.68, 0);
    scarf.rotation.x = Math.PI / 2;
    character.add(scarf);

    // Scarf hanging down the front
    const scarfTail = capsule(
      character,
      0.1,
      0.4,
      darkRedMat,
      [0.22, 1.43, -0.43]
    );

    scarfTail.rotation.z = -0.15;

    // Neck
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.23, 0.32, 12),
      skinMat
    );

    neck.position.y = 1.82;
    character.add(neck);

    // Head
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, 24, 20),
      skinMat
    );

    head.position.y = 2.15;
    head.castShadow = true;
    character.add(head);

    // Hair
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.38),
      mat(0x49302b)
    );

    hair.position.set(0, 2.23, 0.02);
    character.add(hair);

    // Ears
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        skinMat
      );

      ear.position.set(side * 0.44, 2.13, 0);
      character.add(ear);
    }

    // Eyes
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(0.065, 12, 12),
        blackMat
      );

      eye.position.set(side * 0.16, 2.22, -0.4);
      character.add(eye);

      const highlight = new THREE.Mesh(
        new THREE.SphereGeometry(0.022, 8, 8),
        snowMat
      );

      highlight.position.set(side * 0.16 - 0.02, 2.245, -0.45);
      character.add(highlight);

      // Eyebrows
      const brow = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.035, 0.04),
        mat(0x49302b)
      );

      brow.position.set(side * 0.16, 2.34, -0.39);
      character.add(brow);
    }

    // Smile
    const smile = new THREE.Mesh(
      new THREE.TorusGeometry(0.11, 0.025, 6, 12, Math.PI),
      blackMat
    );

    smile.position.set(0, 2.02, -0.435);
    smile.rotation.z = Math.PI;
    character.add(smile);

    // Nose
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.25, 8),
      orangeMat
    );

    nose.rotation.x = -Math.PI / 2;
    nose.position.set(0, 2.12, -0.52);
    character.add(nose);

    // Red winter cap
    const hatBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.2, 16),
      darkRedMat
    );

    hatBand.position.y = 2.53;
    character.add(hatBand);

    const hat = new THREE.Mesh(
      new THREE.ConeGeometry(0.4, 0.68, 16),
      redMat
    );

    hat.position.y = 2.91;
    hat.rotation.z = 0.1;
    character.add(hat);

    const pomPom = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 12, 12),
      snowMat
    );

    pomPom.position.set(0.07, 3.28, 0);
    character.add(pomPom);

    // Backpack
    const backpack = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 1.05, 0.38),
      darkRedMat
    );

    backpack.position.set(0, 1.2, 0.54);
    backpack.castShadow = true;
    character.add(backpack);

    const backpackPocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.42, 0.12),
      redMat
    );

    backpackPocket.position.set(0, 1.05, 0.78);
    character.add(backpackPocket);

    // Arms with animation pivots
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();

    leftArm.position.set(-0.64, 1.65, 0);
    rightArm.position.set(0.64, 1.65, 0);

    character.add(leftArm, rightArm);

    function createArm(group, side) {
      const sleeve = capsule(
        group,
        0.17,
        0.53,
        blueDarkMat,
        [side * 0.08, -0.37, 0]
      );

      sleeve.rotation.z = side * -0.25;

      const glove = capsule(
        group,
        0.16,
        0.18,
        gloveMat,
        [side * 0.13, -0.79, -0.03]
      );

      return { sleeve, glove };
    }

    createArm(leftArm, -1);
    createArm(rightArm, 1);

    // Legs with animation pivots
    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();

    leftLeg.position.set(-0.25, 0.65, 0);
    rightLeg.position.set(0.25, 0.65, 0);

    character.add(leftLeg, rightLeg);

    function createLeg(group) {
      capsule(group, 0.2, 0.55, mat(0x263f62), [0, -0.34, 0]);

      const boot = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.3, 0.68),
        bootMat
      );

      boot.position.set(0, -0.77, -0.1);
      boot.castShadow = true;
      group.add(boot);

      const sole = new THREE.Mesh(
        new THREE.BoxGeometry(0.47, 0.08, 0.69),
        mat(0x121e2c)
      );

      sole.position.set(0, -0.93, -0.1);
      group.add(sole);
    }

    createLeg(leftLeg);
    createLeg(rightLeg);

    player.position.set(0, 0, 0);
    scene.add(player);
    playerTemplateRef.current = player;
    localPlayerRef.current = player;

    // =====================================
    // MINECRAFT-STYLE MOUSE CONTROLS
    // =====================================

    const keys = {};
    let cameraYaw = 0;
    let cameraPitch = 0.12;
    let walkingTime = 0;
    let throwTimer = 0;
    let pointerLocked = false;
    const mouseSensitivity = 0.0025;

    function handleKeyDown(event) {
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", " "].includes(key)) event.preventDefault();
      keys[key] = true;
      if (key === "escape") pointerLocked = false;
    }

    function handleKeyUp(event) {
      keys[event.key.toLowerCase()] = false;
    }

    function handleBlur() {
      Object.keys(keys).forEach((key) => { keys[key] = false; });
      pointerLocked = false;
    }

    function handlePointerLockChange() {
      pointerLocked = document.pointerLockElement === renderer.domElement;
    }

    function handleMouseMove(event) {
      if (!pointerLocked) return;
      cameraYaw -= event.movementX * mouseSensitivity;
      cameraPitch -= event.movementY * mouseSensitivity;
      cameraPitch = THREE.MathUtils.clamp(cameraPitch, -0.22, 0.62);
    }

    function handleCanvasClick() {
      if (connectedRef.current && document.pointerLockElement !== renderer.domElement) {
        renderer.domElement.requestPointerLock?.();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("pointerlockchange", handlePointerLockChange);
    renderer.domElement.addEventListener("click", handleCanvasClick);

    // =====================================
    // SNOWBALLS AND IMPACT PARTICLES
    // =====================================

    const snowballs = [];
    const networkSnowballs = new Map();
    const impactParticles = [];
    const impactRings = [];

    const snowballGeometry = new THREE.SphereGeometry(0.23, 16, 12);
    const snowballMaterial = mat(0xffffff, 0.55);

    function createNetworkSnowball(data) {
      if (!data?.id || networkSnowballs.has(data.id)) return;

      const ball = new THREE.Mesh(snowballGeometry, snowballMaterial);
      const size = Number.isFinite(data.size) ? data.size : 1;
      ball.scale.setScalar(size);
      ball.position.set(data.x, data.y, data.z);
      ball.userData.targetPosition = new THREE.Vector3(data.x, data.y, data.z);
      ball.castShadow = false;
      scene.add(ball);
      networkSnowballs.set(data.id, ball);
    }

    function updateNetworkSnowball(data) {
      const ball = networkSnowballs.get(data.id);
      if (!ball) return;
      if (!ball.userData.targetPosition) {
        ball.userData.targetPosition = ball.position.clone();
      }
      ball.userData.targetPosition.set(data.x, data.y, data.z);
    }

    function impactNetworkSnowball(data) {
      const ball = networkSnowballs.get(data.id);
      const position = new THREE.Vector3(
        Number.isFinite(data.x) ? data.x : 0,
        Number.isFinite(data.y) ? data.y : 0.2,
        Number.isFinite(data.z) ? data.z : 0
      );

      if (ball) {
        scene.remove(ball);
        networkSnowballs.delete(data.id);
      }

      createImpact(position);
    }

    const powerupMeshes = new Map();
    const powerupColors = { health: 0x48e58b, rapid: 0x39c8ff, power: 0xffa33b };

    function createPowerup(data) {
      if (!data?.id || powerupMeshes.has(data.id)) return;
      const group = new THREE.Group();
      const color = powerupColors[data.type] || 0xffffff;
      const crystal = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.48, 1),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.65, roughness: 0.28, metalness: 0.12 })
      );
      crystal.position.y = 1.05;
      group.add(crystal);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.72, 0.055, 8, 28),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.12;
      group.add(ring);
      group.position.set(data.x, 0, data.z);
      group.userData = { id: data.id, type: data.type, baseY: 0 };
      scene.add(group);
      powerupMeshes.set(data.id, group);
    }

    function removePowerup(id) {
      const group = powerupMeshes.get(id);
      if (!group) return;
      scene.remove(group);
      group.traverse((object) => {
        if (object.geometry) object.geometry.dispose();
        if (object.material) {
          if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose());
          else object.material.dispose();
        }
      });
      powerupMeshes.delete(id);
    }

    combatRef.current = {
      powerupSpawn: createPowerup,
      powerupRemove: removePowerup,
      spawn: createNetworkSnowball,
      update: updateNetworkSnowball,
      impact: impactNetworkSnowball
    };

    function createImpact(position) {
      // Bright snow burst: varied particles with individual materials.
      const particleColors = [0xffffff, 0xdff6ff, 0xa8e6ff];

      for (let i = 0; i < 20; i++) {
        const size = 0.045 + Math.random() * 0.085;
        const particleMaterial = new THREE.MeshBasicMaterial({
          color: particleColors[Math.floor(Math.random() * particleColors.length)],
          transparent: true,
          opacity: 1
        });
        const particle = new THREE.Mesh(
          new THREE.SphereGeometry(size, 7, 6),
          particleMaterial
        );

        particle.position.copy(position);
        const angle = Math.random() * Math.PI * 2;
        const spread = 2.2 + Math.random() * 3.8;
        const velocity = new THREE.Vector3(
          Math.cos(angle) * spread,
          1.2 + Math.random() * 4.2,
          Math.sin(angle) * spread
        );

        scene.add(particle);
        impactParticles.push({ mesh: particle, velocity, life: 0.65 + Math.random() * 0.2, maxLife: 0.85 });
      }

      // Expanding icy ring at the point of impact.
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: 0xcaf2ff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false
      });
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.045, 5, 16),
        ringMaterial
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(position);
      ring.position.y = Math.max(0.06, position.y);
      scene.add(ring);
      impactRings.push({ mesh: ring, life: 0.38 });
    }

    function getAimDirection() {
      const horizontal = Math.cos(cameraPitch);
      return new THREE.Vector3(
        -Math.sin(cameraYaw) * horizontal,
        Math.sin(cameraPitch),
        -Math.cos(cameraYaw) * horizontal
      ).normalize();
    }

    let chargeStartedAt = 0;
    let chargeInterval = null;

    function throwSnowball(charge) {
      const direction = getAimDirection();
      const socket = socketRef.current;
      if (socket?.connected && roomCodeRef.current) {
        playGameSound("throw");
        socket.emit("throwSnowball", {
          direction: { x: direction.x, y: direction.y, z: direction.z },
          charge
        });
        throwTimer = 0.35;
      }
    }

    function stopCharging() {
      if (!chargeStartedAt) return;
      const charge = Math.max(0, Math.min(1, (performance.now() - chargeStartedAt) / 1200));
      chargeStartedAt = 0;
      if (chargeInterval) window.clearInterval(chargeInterval);
      chargeInterval = null;
      setIsCharging(false);
      setChargeAmount(0);
      throwSnowball(charge);
    }

    function handlePointerDown(event) {
      if (event.button !== 0) return;
      if (!connectedRef.current) return;
      if (document.pointerLockElement !== renderer.domElement) {
        renderer.domElement.requestPointerLock?.();
        return;
      }
      if (chargeStartedAt) return;
      chargeStartedAt = performance.now();
      setIsCharging(true);
      setChargeAmount(0);
      chargeInterval = window.setInterval(() => {
        const amount = Math.min(1, (performance.now() - chargeStartedAt) / 1200);
        setChargeAmount(amount);
      }, 35);
    }

    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointerup", stopCharging);
    window.addEventListener("pointercancel", stopCharging);

    // =====================================
    // FALLING SNOW
    // =====================================

    const snowCount = 700;
    const snowPositions = new Float32Array(snowCount * 3);

    for (let i = 0; i < snowCount; i++) {
      snowPositions[i * 3] = (Math.random() - 0.5) * 100;
      snowPositions[i * 3 + 1] = Math.random() * 35;
      snowPositions[i * 3 + 2] = (Math.random() - 0.5) * 100;
    }

    const snowGeometry = new THREE.BufferGeometry();

    snowGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(snowPositions, 3)
    );

    const fallingSnowMaterial = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 0.15,
      transparent: true,
      opacity: 0.9,
    });

    const fallingSnow = new THREE.Points(
      snowGeometry,
      fallingSnowMaterial
    );

    scene.add(fallingSnow);

    // =====================================
    // ANIMATION
    // =====================================

    const clock = new THREE.Clock();
    const cameraOffset = new THREE.Vector3();
    const cameraTarget = new THREE.Vector3();
    const upAxis = new THREE.Vector3(0, 1, 0);

    let animationId;
    let networkSendTimer = 0;

    function animate() {
      animationId = requestAnimationFrame(animate);

      const delta = Math.min(clock.getDelta(), 0.05);

      // Camera is controlled by mouse movement while pointer is locked.

      // MOVEMENT RELATIVE TO CAMERA
      let forward = 0;
      let sideways = 0;

      if (keys["w"]) forward += 1;
      if (keys["s"]) forward -= 1;
      if (keys["d"]) sideways += 1;
      if (keys["a"]) sideways -= 1;

      const moveX =
        -Math.sin(cameraYaw) * forward +
        Math.cos(cameraYaw) * sideways;

      const moveZ =
        -Math.cos(cameraYaw) * forward -
        Math.sin(cameraYaw) * sideways;

      const movementLength = Math.sqrt(
        moveX * moveX + moveZ * moveZ
      );

      const isMoving = movementLength > 0;

      if (isMoving) {
        const nx = moveX / movementLength;
        const nz = moveZ / movementLength;
        const speed = 7;

        const nextX = player.position.x + nx * speed * delta;
        const nextZ = player.position.z + nz * speed * delta;

        // Larger map boundaries
        if (
          nextX > -29 &&
          nextX < 29 &&
          !collidesWithSolids(nextX, player.position.z)
        ) {
          player.position.x = nextX;
        }

        if (
          nextZ > -29 &&
          nextZ < 29 &&
          !collidesWithSolids(player.position.x, nextZ)
        ) {
          player.position.z = nextZ;
        }

        player.rotation.y = cameraYaw;

        // Walking animation
        walkingTime += delta * 11;
        leftLeg.rotation.x = Math.sin(walkingTime) * 0.55;
        rightLeg.rotation.x = -Math.sin(walkingTime) * 0.55;

        leftArm.rotation.x = -Math.sin(walkingTime) * 0.4;
        rightArm.rotation.x = Math.sin(walkingTime) * 0.4;

        character.position.y = Math.abs(Math.sin(walkingTime)) * 0.07;
      } else {
        leftLeg.rotation.x = THREE.MathUtils.damp(
          leftLeg.rotation.x, 0, 8, delta
        );

        rightLeg.rotation.x = THREE.MathUtils.damp(
          rightLeg.rotation.x, 0, 8, delta
        );

        leftArm.rotation.x = THREE.MathUtils.damp(
          leftArm.rotation.x, 0, 8, delta
        );

        rightArm.rotation.x = THREE.MathUtils.damp(
          rightArm.rotation.x, 0, 8, delta
        );

        character.position.y = THREE.MathUtils.damp(
          character.position.y, 0, 8, delta
        );
      }

      // Keep the character facing the mouse-controlled camera direction.
      if (connectedRef.current) player.rotation.y = cameraYaw;

      // Throwing animation
      if (throwTimer > 0) {
        throwTimer -= delta;
        rightArm.rotation.x = -1.8 * (throwTimer / 0.35);
        rightArm.rotation.z = -0.8;
      } else {
        rightArm.rotation.z = THREE.MathUtils.damp(
          rightArm.rotation.z, 0, 8, delta
        );
      }

      // SEND LOCAL PLAYER POSITION TO OTHER PLAYERS
      networkSendTimer += delta;
      if (networkSendTimer >= 0.05) {
        networkSendTimer = 0;
        const socket = socketRef.current;
        if (socket?.connected && roomCodeRef.current) {
          socket.emit("playerMove", {
            x: player.position.x,
            z: player.position.z,
            rotation: player.rotation.y
          });
        }
      }

      // THIRD-PERSON CAMERA FOLLOW
      const cameraDistance = 10.5;
      const horizontalDistance = cameraDistance * Math.cos(cameraPitch);
      cameraOffset.set(
        Math.sin(cameraYaw) * horizontalDistance,
        3.2 + Math.sin(cameraPitch) * cameraDistance,
        Math.cos(cameraYaw) * horizontalDistance
      );

      const desiredPosition = player.position.clone().add(cameraOffset);
      camera.position.lerp(desiredPosition, 0.16);

      cameraTarget.copy(player.position);
      cameraTarget.y += 1.45;
      camera.lookAt(cameraTarget);

      // SNOWBALL PHYSICS
      for (let i = snowballs.length - 1; i >= 0; i--) {
        const ball = snowballs[i];
        const velocity = ball.userData.velocity;

        const movement = velocity.clone().multiplyScalar(delta);
        ball.position.add(movement);

        velocity.y -= 12 * delta;
        ball.userData.distance += movement.length();

        const hitSolid = solidObjects.some((box) =>
          ball.position.x + 0.23 > box.minX &&
          ball.position.x - 0.23 < box.maxX &&
          ball.position.z + 0.23 > box.minZ &&
          ball.position.z - 0.23 < box.maxZ &&
          ball.position.y < box.height
        );

        const hitWall =
          Math.abs(ball.position.x) > 30 ||
          Math.abs(ball.position.z) > 30;

        const hitGround = ball.position.y <= 0.23;
        const tooFar = ball.userData.distance > 45;

        if (hitSolid || hitWall || hitGround || tooFar) {
          createImpact(ball.position);
          scene.remove(ball);
          snowballs.splice(i, 1);
        }
      }

      // Smooth remote snowball movement between server updates.
      // The server sends snapshots periodically; this eases each ball toward
      // the latest authoritative position on every rendered frame.
      const snowballBlend = 1 - Math.exp(-delta * 24);
      for (const ball of networkSnowballs.values()) {
        const target = ball.userData.targetPosition;
        if (target) ball.position.lerp(target, snowballBlend);
      }

      // Floating power-ups are collected through the server, which validates distance.
      for (const [powerupId, pickup] of powerupMeshes) {
        pickup.children[0].rotation.y += delta * 1.8;
        pickup.children[0].rotation.x += delta * 0.8;
        pickup.children[0].position.y = 1.05 + Math.sin(performance.now() * 0.0028 + pickup.position.x) * 0.16;
        pickup.children[1].rotation.z += delta * 1.1;
        const dx = player.position.x - pickup.position.x;
        const dz = player.position.z - pickup.position.z;
        if (connectedRef.current && dx * dx + dz * dz < 1.7 * 1.7) {
          socketRef.current?.emit("collectPowerup", { id: powerupId });
        }
      }

      // IMPACT PARTICLES
      for (let i = impactParticles.length - 1; i >= 0; i--) {
        const particle = impactParticles[i];

        particle.mesh.position.addScaledVector(
          particle.velocity,
          delta
        );

        particle.velocity.y -= 8 * delta;
        particle.life -= delta;
        particle.mesh.material.opacity = Math.max(0, particle.life / particle.maxLife);
        particle.mesh.scale.multiplyScalar(0.985);

        if (particle.life <= 0) {
          scene.remove(particle.mesh);
          particle.mesh.geometry.dispose();
          particle.mesh.material.dispose();
          impactParticles.splice(i, 1);
        }
      }

      // EXPANDING IMPACT RINGS
      for (let i = impactRings.length - 1; i >= 0; i--) {
        const ring = impactRings[i];
        ring.life -= delta;
        const progress = 1 - Math.max(0, ring.life) / 0.38;
        const scale = 1 + progress * 3.2;
        ring.mesh.scale.set(scale, scale, scale);
        ring.mesh.material.opacity = Math.max(0, ring.life / 0.38);

        if (ring.life <= 0) {
          scene.remove(ring.mesh);
          ring.mesh.geometry.dispose();
          ring.mesh.material.dispose();
          impactRings.splice(i, 1);
        }
      }

      // FALLING SNOW
      const positions = snowGeometry.attributes.position.array;

      for (let i = 0; i < snowCount; i++) {
        positions[i * 3 + 1] -= 3 * delta;

        if (positions[i * 3 + 1] < 0) {
          positions[i * 3 + 1] = 35;
        }
      }

      snowGeometry.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);
    }

    animate();

    // =====================================
    // RESIZE
    // =====================================

    function handleResize() {
      const width = container.clientWidth;
      const height = container.clientHeight;

      if (!width || !height) return;

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    }

    window.addEventListener("resize", handleResize);

    // =====================================
    // CLEANUP
    // =====================================

    return () => {
      cancelAnimationFrame(animationId);

      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("pointerlockchange", handlePointerLockChange);

      renderer.domElement.removeEventListener("click", handleCanvasClick);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointerup", stopCharging);
      window.removeEventListener("pointercancel", stopCharging);
      if (chargeInterval) window.clearInterval(chargeInterval);
      if (document.pointerLockElement === renderer.domElement) document.exitPointerLock?.();

      renderer.dispose();
      sceneRef.current = null;
      playerTemplateRef.current = null;
      localPlayerRef.current = null;
      remotePlayersRef.current.clear();
      networkSnowballs.clear();
      combatRef.current = null;

      if (container.contains(renderer.domElement)) {
        container.removeChild(renderer.domElement);
      }

      scene.traverse((object) => {
        if (object.geometry) object.geometry.dispose();

        if (object.material) {
          if (Array.isArray(object.material)) {
            object.material.forEach((material) => material.dispose());
          } else {
            object.material.dispose();
          }
        }
      });
    };
  }, []);

  useEffect(() => {
    return () => {
      if (hitFeedbackTimerRef.current) {
        window.clearTimeout(hitFeedbackTimerRef.current);
      }
    };
  }, []);

  return (
    <div className="app">
      <style>{`
        @keyframes incomingHitShake {
          0%, 100% { transform: translate3d(0, 0, 0); }
          15% { transform: translate3d(-5px, 2px, 0); }
          30% { transform: translate3d(5px, -2px, 0); }
          45% { transform: translate3d(-4px, -1px, 0); }
          60% { transform: translate3d(4px, 1px, 0); }
          75% { transform: translate3d(-2px, 0, 0); }
        }
        .incoming-hit-shake {
          animation: incomingHitShake 260ms ease-out;
          transform-origin: center;
        }
      `}</style>
      {connected && (
        <header className="game-header">
          <h1>❄ SNOWBALL ARENA</h1>
          <div className="player-status">
            <span>🟢 {username || "Player"}</span>
            <span>❤️ {playerStats.find((p) => p.id === socketRef.current?.id)?.health ?? 100} HP</span>
            <span>⭐ {playerStats.find((p) => p.id === socketRef.current?.id)?.score ?? 0} Hits</span>
            <button
              onClick={() => { setAudioSettingsOpen((open) => !open); startAmbientSound(); }}
              aria-expanded={audioSettingsOpen}
              style={{ padding: "7px 11px", borderRadius: "8px", border: "1px solid rgba(155,220,255,0.45)", background: "rgba(8,32,52,0.8)", color: "#eaf8ff", cursor: "pointer", fontWeight: 700 }}
            >
              ⚙️ AUDIO SETTINGS
            </button>
          </div>
        </header>
      )}

      {connected && audioSettingsOpen && (
        <section style={{ position: "fixed", top: 76, right: 18, zIndex: 30, width: "min(320px, calc(100vw - 36px))", padding: "18px", borderRadius: "14px", color: "#eef8ff", background: "rgba(5, 22, 40, 0.96)", border: "1px solid rgba(139,216,255,0.55)", boxShadow: "0 16px 45px rgba(0,0,0,0.4)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
            <strong style={{ letterSpacing: "1px" }}>AUDIO SETTINGS</strong>
            <button onClick={() => setAudioSettingsOpen(false)} style={{ border: 0, background: "transparent", color: "white", fontSize: "20px", cursor: "pointer" }}>✕</button>
          </div>
          <label style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontWeight: 700 }}>
            <span>Sound effects</span><span>{soundEnabled ? `${sfxVolume}%` : "Muted"}</span>
          </label>
          <input aria-label="Sound effects volume" type="range" min="0" max="100" value={sfxVolume} onChange={(event) => { setSfxVolume(Number(event.target.value)); setSoundEnabled(Number(event.target.value) > 0); }} style={{ width: "100%", accentColor: "#8bd8ff" }} />
          <label style={{ display: "flex", justifyContent: "space-between", margin: "16px 0 8px", fontWeight: 700 }}>
            <span>Winter ambience</span><span>{ambienceVolume}%</span>
          </label>
          <input aria-label="Winter ambience volume" type="range" min="0" max="100" value={ambienceVolume} onChange={(event) => setAmbienceVolume(Number(event.target.value))} style={{ width: "100%", accentColor: "#8bd8ff" }} />
          <p style={{ color: "#a9c9dc", fontSize: "12px", lineHeight: 1.5, margin: "12px 0 0" }}>Adjust game effects and soft winter wind independently.</p>
        </section>
      )}

      <main className="game-container">
        <div
          className={connected && hitFeedback ? "incoming-hit-shake" : ""}
          style={{ position: "relative" }}
        >
          <div ref={mountRef} className="game-screen" />
          {connected && hitFeedback && (
            <div
              aria-live="polite"
              style={{
                position: "absolute",
                inset: 0,
                zIndex: 8,
                pointerEvents: "none",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "radial-gradient(ellipse at center, transparent 35%, rgba(255,35,45,0.42) 100%)",
                border: "5px solid rgba(255,55,65,0.72)",
                boxSizing: "border-box",
                animation: "damageFlash 420ms ease-out forwards"
              }}
            >
              <span style={{
                color: "#fff",
                fontSize: "clamp(18px, 3vw, 30px)",
                fontWeight: 1000,
                letterSpacing: "3px",
                textShadow: "0 2px 12px #8b1018, 0 0 20px #ff2638"
              }}>− HIT −</span>
              <style>{`@keyframes damageFlash { 0% { opacity: 1; } 35% { opacity: .9; } 100% { opacity: 0; } }`}</style>
            </div>
          )}
          {connected && (
            <div style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)", zIndex: 6, pointerEvents: "none", display: "flex", flexDirection: "column", alignItems: "center", gap: "10px" }}>
              <div style={{ color: isCharging && chargeAmount >= 1 ? "#ffd45e" : "white", fontSize: "26px", fontWeight: 300, lineHeight: 1, textShadow: "0 1px 5px #001526, 0 0 3px #001526" }}>+</div>
              {isCharging && (
                <div style={{ width: "150px", padding: "7px 9px", borderRadius: "9px", background: "rgba(3,18,32,0.88)", border: "1px solid rgba(190,230,255,0.65)", boxShadow: "0 4px 16px rgba(0,0,0,0.35)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", color: "#eaf8ff", fontSize: "10px", fontWeight: 900, letterSpacing: "1px", marginBottom: "5px" }}><span>CHARGING</span><span>{Math.round(chargeAmount * 100)}%</span></div>
                  <div style={{ height: "8px", background: "rgba(255,255,255,0.18)", borderRadius: "8px", overflow: "hidden" }}>
                    <div style={{ width: `${chargeAmount * 100}%`, height: "100%", borderRadius: "8px", background: "linear-gradient(90deg,#7bdcff,#ffd45e)", transition: "width 35ms linear" }} />
                  </div>
                  <div style={{ color: "#bcd9eb", fontSize: "9px", textAlign: "center", marginTop: "4px" }}>RELEASE TO THROW</div>
                </div>
              )}
            </div>
          )}

          {connected && Object.entries(activePowerups).some(([, expiry]) => expiry > powerupNow) && (
            <div style={{ position: "absolute", left: 14, bottom: 14, zIndex: 7, display: "flex", flexDirection: "column", gap: 7, pointerEvents: "none" }}>
              {Object.entries(activePowerups).filter(([, expiry]) => expiry > powerupNow).map(([type, expiry]) => {
                const remaining = Math.max(0, (expiry - powerupNow) / 1000);
                const details = {
                  rapid: { label: "RAPID FIRE", icon: "⚡", color: "#39c8ff" },
                  power: { label: "POWER THROW", icon: "💥", color: "#ffad52" }
                }[type];
                if (!details) return null;
                return (
                  <div key={type} style={{ minWidth: 132, padding: "7px 10px", borderRadius: 9, color: "#f3fbff", background: "rgba(3,18,32,0.88)", border: `1px solid ${details.color}`, boxShadow: "0 3px 12px rgba(0,0,0,0.3)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 10, fontWeight: 900, letterSpacing: ".7px" }}><span>{details.icon} {details.label}</span><span>{remaining.toFixed(1)}s</span></div>
                    <div style={{ height: 4, marginTop: 6, borderRadius: 4, background: "rgba(255,255,255,.18)", overflow: "hidden" }}><div style={{ width: `${Math.min(100, remaining / 8 * 100)}%`, height: "100%", background: details.color }} /></div>
                  </div>
                );
              })}
            </div>
          )}

          {!connected && (
            <div style={{
              position: "absolute", inset: 0, zIndex: 20,
              display: "flex", alignItems: "center", justifyContent: "center",
              padding: "22px", overflow: "auto",
              background: "linear-gradient(110deg, rgba(3,16,31,0.48), rgba(3,16,31,0.78))"
            }}>
              <div style={{
                width: "min(430px, 96%)", padding: "30px",
                borderRadius: "22px", color: "#f3f9ff",
                background: "linear-gradient(145deg, rgba(12,42,67,0.97), rgba(8,22,40,0.97))",
                border: "1px solid rgba(157,218,255,0.65)",
                boxShadow: "0 24px 70px rgba(0,0,0,0.48)",
                backdropFilter: "blur(12px)"
              }}>
                <div style={{ textAlign: "center", marginBottom: "24px" }}>
                  <div style={{ fontSize: "42px" }}>❄️</div>
                  <div style={{ fontSize: "12px", letterSpacing: "4px", color: "#9bdcff", fontWeight: 800 }}>WELCOME TO</div>
                  <h1 style={{ margin: "7px 0", fontSize: "clamp(28px, 5vw, 38px)", lineHeight: 1.1 }}>SNOWBALL ARENA</h1>
                  <p style={{ color: "#b9d2e5", margin: 0 }}>Enter the winter battlefield. Challenge your friends.</p>
                </div>

                <label style={{ display: "block", fontSize: "12px", fontWeight: 800, letterSpacing: "1.5px", marginBottom: "7px", color: "#b9dff7" }}>PLAYER NAME</label>
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  onKeyDown={(event) => event.stopPropagation()}
                  placeholder="Enter your username"
                  maxLength={16}
                  style={{ boxSizing: "border-box", width: "100%", padding: "14px", borderRadius: "10px", border: "1px solid #527c9c", background: "#0a2035", color: "white", fontSize: "16px", outline: "none", marginBottom: "14px" }}
                />

                <button onClick={() => connectToRoom({ type: "create" })} style={{ width: "100%", padding: "15px", borderRadius: "10px", border: 0, cursor: "pointer", background: "linear-gradient(90deg, #8bd8ff, #c4edff)", color: "#09243a", fontSize: "15px", fontWeight: 900, letterSpacing: "1px", boxShadow: "0 5px 18px rgba(80,180,235,0.22)" }}>
                  CREATE ROOM
                </button>

                <div style={{ display: "flex", alignItems: "center", gap: "12px", margin: "19px 0", color: "#7798b1", fontSize: "11px", fontWeight: 800, letterSpacing: "2px" }}>
                  <div style={{ height: "1px", flex: 1, background: "#34536d" }} /> OR JOIN A ROOM <div style={{ height: "1px", flex: 1, background: "#34536d" }} />
                </div>

                <div style={{ display: "flex", gap: "9px" }}>
                  <input
                    value={roomCodeInput}
                    onChange={(event) => setRoomCodeInput(event.target.value.toUpperCase())}
                    onKeyDown={(event) => event.stopPropagation()}
                    placeholder="ROOM CODE"
                    maxLength={5}
                    style={{ boxSizing: "border-box", minWidth: 0, flex: 1, padding: "13px", borderRadius: "10px", border: "1px solid #527c9c", background: "#0a2035", color: "white", fontSize: "15px", letterSpacing: "3px", textTransform: "uppercase" }}
                  />
                  <button onClick={() => connectToRoom({ type: "join", code: roomCodeInput })} style={{ padding: "0 20px", borderRadius: "10px", border: "1px solid #75bde8", cursor: "pointer", background: "#17486a", color: "white", fontWeight: 900 }}>JOIN</button>
                </div>

                <p style={{ minHeight: "20px", margin: "14px 0 0", textAlign: "center", color: connectionMessage.startsWith("Could") || connectionMessage.includes("not found") ? "#ff9b9b" : "#a9c7dc", fontSize: "13px" }}>{connectionMessage}</p>
                <p style={{ margin: "8px 0 0", textAlign: "center", color: "#7798b1", fontSize: "11px" }}>WASD to move · Move mouse to aim · Left click to throw</p>
              </div>
            </div>
          )}

          {connected && (
            <div style={{ position: "absolute", top: "14px", right: "16px", zIndex: 8, padding: "9px 13px", borderRadius: "9px", color: "white", background: "rgba(7,29,48,0.9)", border: "1px solid #70bde8", fontSize: "13px", fontWeight: 800 }}>
              ROOM {roomCode} · {playerCount}/4 PLAYERS
            </div>
          )}

          {connected && matchStatus === "playing" && eventFeed.length > 0 && (
            <div style={{
              position: "absolute", top: "76px", right: "16px", zIndex: 8,
              width: "min(290px, calc(100% - 32px))", display: "flex",
              flexDirection: "column", gap: "6px", pointerEvents: "none"
            }}>
              {eventFeed.map((event) => (
                <div key={event.id} style={{
                  padding: "9px 12px", borderRadius: "9px",
                  color: "#f5fbff", fontSize: "12px", fontWeight: 750,
                  background: event.kind === "elimination"
                    ? "rgba(105, 31, 48, 0.92)"
                    : "rgba(8, 39, 61, 0.9)",
                  border: event.kind === "elimination"
                    ? "1px solid rgba(255,150,165,0.75)"
                    : "1px solid rgba(125,205,245,0.55)",
                  boxShadow: "0 4px 14px rgba(0,0,0,0.22)"
                }}>
                  {event.text}
                </div>
              ))}
            </div>
          )}

          {connected && (matchStatus === "waiting" || matchStatus === "countdown") && (
            <div style={{
              position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)",
              zIndex: 9, width: "min(390px, calc(100% - 32px))", boxSizing: "border-box",
              padding: "22px", borderRadius: "18px", textAlign: "center", color: "#f3f9ff",
              background: "linear-gradient(145deg, rgba(8,34,57,0.96), rgba(8,19,36,0.96))",
              border: "1px solid rgba(145,215,255,0.75)", boxShadow: "0 18px 55px rgba(0,0,0,0.42)",
              backdropFilter: "blur(9px)"
            }}>
              <div style={{ fontSize: "11px", letterSpacing: "3px", fontWeight: 900, color: "#9bdcff" }}>SNOWBALL ARENA LOBBY</div>
              <h2 style={{ margin: "8px 0 5px", fontSize: "25px" }}>
                {matchStatus === "countdown" ? "GET READY!" : "WAITING FOR PLAYERS"}
              </h2>
              <p style={{ margin: "0 0 15px", color: "#b9d2e5", fontSize: "13px" }}>
                {matchStatus === "countdown" ? "The battle is about to begin" : "Share your room code and invite your friends."}
              </p>
              {matchStatus === "countdown" ? (
                <div style={{ fontSize: "56px", lineHeight: 1.1, fontWeight: 900, color: "#a8e3ff", textShadow: "0 0 22px rgba(100,195,255,0.45)" }}>{countdownValue}</div>
              ) : (
                <div style={{ display: "flex", justifyContent: "center", gap: "7px", marginBottom: "15px" }}>
                  {[0, 1, 2, 3].map((slot) => (
                    <div key={slot} style={{ width: "42px", height: "7px", borderRadius: "9px", background: slot < playerStats.length ? "#8bd8ff" : "rgba(160,200,225,0.22)" }} />
                  ))}
                </div>
              )}
              <div style={{ textAlign: "left", padding: "12px 14px", borderRadius: "12px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(190,225,245,0.13)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", color: "#9bdcff", fontSize: "11px", letterSpacing: "1.5px", fontWeight: 900 }}>
                  <span>PLAYERS IN ROOM</span><span>{playerStats.length}/4</span>
                </div>
                {playerStats.length ? playerStats.map((p) => (
                  <div key={p.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", padding: "8px 0", borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                    <span style={{ fontWeight: 700 }}>{p.id === socketRef.current?.id ? "❄ " : "☃ "}{p.username}{p.id === socketRef.current?.id ? " (You)" : ""}</span>
                    <span style={{ color: "#8fe0ae", fontSize: "11px", fontWeight: 800 }}>READY</span>
                  </div>
                )) : <div style={{ color: "#b9d2e5", fontSize: "13px" }}>Waiting for player details…</div>}
              </div>
              {matchStatus === "waiting" && <div style={{ marginTop: "13px", color: "#a9c7dc", fontSize: "12px" }}>{playerStats.length < 2 ? "At least 2 players are needed to start." : "Players joined! Starting shortly…"}</div>}
            </div>
          )}

        {(combatMessage || eliminationMessage) && (
          <div style={{ padding: "9px 14px", marginBottom: "10px", borderRadius: "9px", background: eliminationMessage ? "#71333b" : "#174b68", color: "white", fontWeight: 600 }}>
            {eliminationMessage || combatMessage}
          </div>
        )}

          {connected && streakAnnouncement && matchStatus === "playing" && (
            <div style={{
              position: "absolute",
              top: "82px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 15,
              padding: "12px 22px",
              borderRadius: "14px",
              color: "#fff4c2",
              background: "linear-gradient(135deg, rgba(105,48,12,.96), rgba(45,29,18,.96))",
              border: "2px solid #ffc45c",
              boxShadow: "0 0 24px rgba(255,170,45,.55)",
              fontSize: "18px",
              fontWeight: 900,
              letterSpacing: "1.5px",
              textAlign: "center",
              pointerEvents: "none"
            }}>
              🔥 {streakAnnouncement}
            </div>
          )}

          {connected && killStreak > 0 && matchStatus === "playing" && (
            <div style={{
              position: "absolute",
              top: "16px",
              right: "18px",
              zIndex: 8,
              padding: "8px 12px",
              borderRadius: "10px",
              color: "#ffe4a3",
              background: "rgba(42,25,12,.88)",
              border: "1px solid rgba(255,190,80,.65)",
              fontSize: "12px",
              fontWeight: 900,
              pointerEvents: "none"
            }}>
              🔥 {killStreak} ELIMINATION{killStreak === 1 ? "" : "S"}
            </div>
          )}

          {connected && (
            <div style={{
              position: "absolute",
              top: "16px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 7,
              minWidth: "150px",
              textAlign: "center",
              padding: "9px 20px",
              borderRadius: "12px",
              color: "white",
              background: matchStatus === "playing" ? "rgba(10, 31, 49, 0.94)" : "rgba(25, 54, 75, 0.92)",
              border: "2px solid rgba(180, 225, 255, 0.75)",
              boxShadow: "0 6px 20px rgba(0,0,0,0.3)",
              pointerEvents: "none"
            }}>
              <div style={{ fontSize: "11px", fontWeight: 800, letterSpacing: "2px" }}>
                {matchStatus === "playing" ? "TIME REMAINING" : matchStatus === "finished" ? "MATCH OVER" : "WAITING FOR PLAYERS"}
              </div>
              <div style={{ fontSize: "30px", lineHeight: 1.15, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>
                {`${Math.floor(matchTime / 60)}:${String(matchTime % 60).padStart(2, "0")}`}
              </div>
              {matchStatus === "waiting" && <div style={{ fontSize: "11px" }}>Match starts when 2 players join</div>}
            </div>
          )}

          {connected && (
            <div style={{
              position: "absolute",
              top: "16px",
              left: "16px",
              right: "16px",
              zIndex: 5,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: "12px",
              pointerEvents: "none"
            }}>
              {playerStats.map((p) => {
                const isMe = p.id === socketRef.current?.id;
                const health = Math.max(0, Math.min(100, p.health ?? 100));
                return (
                  <div key={p.id} style={{
                    width: "min(310px, 44%)",
                    minWidth: "210px",
                    padding: "14px 16px",
                    borderRadius: "14px",
                    background: isMe ? "rgba(8, 35, 61, 0.94)" : "rgba(38, 27, 48, 0.92)",
                    border: isMe ? "2px solid #66c7ff" : "2px solid #e5a0b5",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
                    color: "#ffffff",
                    opacity: p.eliminated ? 0.65 : 1,
                    backdropFilter: "blur(8px)"
                  }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "9px" }}>
                      <strong style={{ fontSize: "clamp(17px, 2vw, 23px)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {isMe ? "YOU · " : ""}{p.username}
                      </strong>
                      <span style={{ fontSize: "14px", fontWeight: 800, whiteSpace: "nowrap" }}>
                        ⭐ {p.score ?? 0}
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "6px" }}>
                      <span style={{ fontSize: "13px", fontWeight: 700, letterSpacing: "1px" }}>HEALTH</span>
                      <strong style={{ fontSize: "20px", fontVariantNumeric: "tabular-nums" }}>{health}<span style={{ fontSize: "12px" }}> / 100</span></strong>
                    </div>
                    <div style={{ height: "15px", width: "100%", overflow: "hidden", borderRadius: "99px", background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.35)" }}>
                      <div style={{
                        width: `${health}%`,
                        height: "100%",
                        borderRadius: "99px",
                        background: health > 60 ? "linear-gradient(90deg, #20c76a, #8be85a)" : health > 25 ? "linear-gradient(90deg, #e8a52b, #ffda55)" : "linear-gradient(90deg, #d73535, #ff7777)",
                        transition: "width 220ms ease"
                      }} />
                    </div>
                    {p.eliminated && <div style={{ marginTop: "8px", fontSize: "13px", fontWeight: 900, color: "#ff9b9b", letterSpacing: "1px" }}>ELIMINATED</div>}
                  </div>
                );
              })}
            </div>
          )}

          {connected && matchStatus === "finished" && matchResult && (
            <div style={{
              position: "absolute",
              inset: 0,
              zIndex: 10,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "20px",
              background: "rgba(3, 13, 25, 0.72)",
              backdropFilter: "blur(5px)"
            }}>
              <div style={{
                width: "min(440px, 94%)",
                padding: "28px",
                borderRadius: "20px",
                textAlign: "center",
                color: "white",
                background: "linear-gradient(145deg, #123c5c, #111d36)",
                border: "2px solid #8bd8ff",
                boxShadow: "0 18px 55px rgba(0,0,0,0.5)"
              }}>
                <div style={{ fontSize: "42px", marginBottom: "8px" }}>
                  {matchResult.winnerId === socketRef.current?.id ? "🏆" : matchResult.winnerId ? "❄️" : "🤝"}
                </div>
                <div style={{ fontSize: "12px", letterSpacing: "3px", fontWeight: 800, color: "#a9dfff" }}>SNOWBALL ARENA</div>
                <h2 style={{ fontSize: "30px", margin: "8px 0 6px" }}>
                  {matchResult.winnerId === socketRef.current?.id ? "YOU WIN!" : matchResult.winnerId ? "MATCH OVER" : "IT'S A DRAW!"}
                </h2>
                <p style={{ margin: "0 0 18px", color: "#d6e9f5" }}>
                  {matchResult.winnerName ? `${matchResult.winnerName} wins the match!` : "No winner this time."}
                </p>
                <div style={{ textAlign: "left", marginBottom: "20px", background: "rgba(0,0,0,0.2)", borderRadius: "12px", padding: "12px 15px" }}>
                  {[...(matchResult.players || [])].sort((a, b) => (b.score || 0) - (a.score || 0)).map((p) => (
                    <div key={p.id} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid rgba(255,255,255,0.12)" }}>
                      <span>{p.username}{p.id === socketRef.current?.id ? " (You)" : ""}</span>
                      <strong>⭐ {p.score || 0} hits</strong>
                    </div>
                  ))}
                </div>
                <button onClick={requestPlayAgain} style={{
                  width: "100%",
                  padding: "13px 18px",
                  border: 0,
                  borderRadius: "10px",
                  background: "#8bd8ff",
                  color: "#09243a",
                  fontWeight: 900,
                  fontSize: "16px",
                  cursor: "pointer"
                }}>
                  PLAY AGAIN
                </button>
              </div>
            </div>
          )}
        </div>

        {connected && <div className="game-controls">
          <span><b>W A S D</b> Move</span>
          <span><b>Mouse</b> Look and aim</span>
          <span><b>Hold + release left click</b> Charge and throw</span>
          <span><b>Esc</b> Release mouse</span>
        </div>}
      </main>
    </div>
  );
}

export default App;
