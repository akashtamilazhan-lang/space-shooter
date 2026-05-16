import * as THREE from "three";

// --- Constants ---
const VIEW_W = 20;
const VIEW_H = 14;
const PLAYER_SPEED = 12;
const BULLET_SPEED = 22;
const ENEMY_BULLET_SPEED = 10;
const FIRE_COOLDOWN = 0.14;
const MAX_LIVES = 3;
const INVULN_TIME = 2;

// --- DOM ---
const canvas = document.getElementById("game");
const scoreEl = document.getElementById("score");
const waveEl = document.getElementById("wave");
const livesEl = document.getElementById("lives");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlay-title");
const overlaySubtitle = document.getElementById("overlay-subtitle");
const overlayScore = document.getElementById("overlay-score");
const overlayBtn = document.getElementById("overlay-btn");

// --- Renderer & scene ---
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x030510);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(
  -VIEW_W / 2,
  VIEW_W / 2,
  VIEW_H / 2,
  -VIEW_H / 2,
  0.1,
  100
);
camera.position.z = 10;

// --- Textures (procedural) ---
function makeShipTexture(color, accent) {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "transparent";
  ctx.fillRect(0, 0, size, size);
  ctx.beginPath();
  ctx.moveTo(size / 2, 4);
  ctx.lineTo(size - 8, size - 12);
  ctx.lineTo(size / 2, size - 20);
  ctx.lineTo(8, size - 12);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(size / 2, size - 18);
  ctx.lineTo(size / 2 - 6, size - 8);
  ctx.lineTo(size / 2 + 6, size - 8);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.7;
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeEnemyTexture(hue) {
  const size = 48;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  ctx.fillStyle = `hsl(${hue}, 70%, 45%)`;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `hsl(${hue}, 90%, 65%)`;
  ctx.beginPath();
  ctx.ellipse(size / 2, size / 2 - 4, 8, 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `hsl(${hue}, 80%, 30%)`;
  ctx.lineWidth = 2;
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

const playerTex = makeShipTexture("#44ccff", "#a8eeff");
const enemyTexBasic = makeEnemyTexture(0);
const enemyTexFast = makeEnemyTexture(280);
const enemyTexTank = makeEnemyTexture(120);

// --- Starfield ---
const starGroup = new THREE.Group();
scene.add(starGroup);
const starCount = 120;
const starGeo = new THREE.BufferGeometry();
const starPositions = new Float32Array(starCount * 3);
const starSpeeds = new Float32Array(starCount);
for (let i = 0; i < starCount; i++) {
  starPositions[i * 3] = (Math.random() - 0.5) * VIEW_W;
  starPositions[i * 3 + 1] = (Math.random() - 0.5) * VIEW_H;
  starPositions[i * 3 + 2] = -1 - Math.random();
  starSpeeds[i] = 0.5 + Math.random() * 2;
}
starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
const starMat = new THREE.PointsMaterial({
  color: 0xffffff,
  size: 0.06,
  transparent: true,
  opacity: 0.8,
  sizeAttenuation: true,
});
const stars = new THREE.Points(starGeo, starMat);
starGroup.add(stars);

// --- Game state ---
let state = "menu";
let score = 0;
let wave = 1;
let lives = MAX_LIVES;
let invulnTimer = 0;
let fireTimer = 0;
let spawnTimer = 0;
let waveKills = 0;
let waveTarget = 8;
let paused = false;

const keys = new Set();

// --- Entity pools ---
const bullets = [];
const enemyBullets = [];
const enemies = [];
const particles = [];

function createSprite(texture, w, h) {
  const mat = new THREE.SpriteMaterial({ map: texture, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(w, h, 1);
  scene.add(sprite);
  return sprite;
}

// --- Player ---
const player = createSprite(playerTex, 1.2, 1.2);
player.position.set(0, -VIEW_H / 2 + 1.8, 0);
const playerHitbox = { w: 0.7, h: 0.9 };

// --- Helpers ---
function aabbOverlap(a, b, aw, ah, bw, bh) {
  return (
    Math.abs(a.x - b.x) < (aw + bw) / 2 &&
    Math.abs(a.y - b.y) < (ah + bh) / 2
  );
}

function spawnBullet(x, y, dy, isEnemy = false) {
  const geo = new THREE.PlaneGeometry(isEnemy ? 0.12 : 0.08, isEnemy ? 0.35 : 0.5);
  const mat = new THREE.MeshBasicMaterial({
    color: isEnemy ? 0xff4466 : 0x66ffcc,
    transparent: true,
    opacity: 0.95,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, 0.5);
  scene.add(mesh);
  const pool = isEnemy ? enemyBullets : bullets;
  pool.push({ mesh, vy: dy, w: isEnemy ? 0.12 : 0.08, h: isEnemy ? 0.35 : 0.5 });
}

function spawnEnemy(type = "basic") {
  const configs = {
    basic: { tex: enemyTexBasic, w: 0.9, h: 0.9, hp: 1, speed: 2 + wave * 0.15, score: 100, shoot: 0.002 },
    fast: { tex: enemyTexFast, w: 0.7, h: 0.7, hp: 1, speed: 4 + wave * 0.2, score: 150, shoot: 0.001 },
    tank: { tex: enemyTexTank, w: 1.2, h: 1.2, hp: 3, speed: 1.2 + wave * 0.1, score: 300, shoot: 0.008 },
  };
  const cfg = configs[type] || configs.basic;
  const sprite = createSprite(cfg.tex, cfg.w, cfg.h);
  const x = (Math.random() - 0.5) * (VIEW_W - 2);
  sprite.position.set(x, VIEW_H / 2 + 1, 0);
  const zigzag = Math.random() > 0.5 ? 1 : -1;
  enemies.push({
    sprite,
    type,
    hp: cfg.hp,
    speed: cfg.speed,
    score: cfg.score,
    shootChance: cfg.shoot,
    w: cfg.w * 0.8,
    h: cfg.h * 0.8,
    zigzag,
    phase: Math.random() * Math.PI * 2,
  });
}

function spawnExplosion(x, y, color = 0x44aaff, count = 14) {
  for (let i = 0; i < count; i++) {
    const geo = new THREE.PlaneGeometry(0.15, 0.15);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, 0.3);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const speed = 2 + Math.random() * 5;
    scene.add(mesh);
    particles.push({
      mesh,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.4 + Math.random() * 0.3,
      maxLife: 0.7,
    });
  }
}

function removeBullet(b, pool) {
  scene.remove(b.mesh);
  b.mesh.geometry.dispose();
  b.mesh.material.dispose();
  const idx = pool.indexOf(b);
  if (idx >= 0) pool.splice(idx, 1);
}

function removeEnemy(e) {
  scene.remove(e.sprite);
  e.sprite.material.dispose();
  const idx = enemies.indexOf(e);
  if (idx >= 0) enemies.splice(idx, 1);
}

function updateHUD() {
  scoreEl.textContent = score;
  waveEl.textContent = wave;
  livesEl.innerHTML = "";
  for (let i = 0; i < MAX_LIVES; i++) {
    const span = document.createElement("span");
    span.className = "life-icon" + (i < lives ? "" : " empty");
    livesEl.appendChild(span);
  }
}

function showOverlay(title, subtitle, btnText, showScore = false) {
  overlay.classList.remove("hidden");
  overlayTitle.textContent = title;
  overlaySubtitle.textContent = subtitle;
  overlayBtn.textContent = btnText;
  if (showScore) {
    overlayScore.textContent = `Final score: ${score}`;
    overlayScore.classList.remove("hidden");
  } else {
    overlayScore.classList.add("hidden");
  }
}

function hideOverlay() {
  overlay.classList.add("hidden");
}

function clearEntities() {
  [...bullets, ...enemyBullets, ...enemies, ...particles].forEach((e) => {
    const obj = e.mesh || e.sprite;
    if (obj) scene.remove(obj);
    if (e.mesh?.geometry) e.mesh.geometry.dispose();
    if (e.mesh?.material) e.mesh.material.dispose();
    if (e.sprite?.material) e.sprite.material.dispose();
  });
  bullets.length = 0;
  enemyBullets.length = 0;
  enemies.length = 0;
  particles.length = 0;
}

function startGame() {
  clearEntities();
  score = 0;
  wave = 1;
  lives = MAX_LIVES;
  waveKills = 0;
  waveTarget = 8;
  invulnTimer = INVULN_TIME;
  fireTimer = 0;
  spawnTimer = 0;
  player.position.set(0, -VIEW_H / 2 + 1.8, 0);
  player.material.opacity = 1;
  paused = false;
  state = "playing";
  hideOverlay();
  updateHUD();
}

function gameOver() {
  state = "gameover";
  showOverlay("GAME OVER", "The void claims another pilot.", "TRY AGAIN", true);
}

function nextWave() {
  wave++;
  waveKills = 0;
  waveTarget = 6 + wave * 2;
  spawnTimer = 0;
  updateHUD();
}

// --- Input ---
window.addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (e.code === "Space") e.preventDefault();
  if (e.code === "KeyP" && state === "playing") {
    paused = !paused;
    if (paused) {
      showOverlay("PAUSED", "Press P or click to resume.", "RESUME");
    } else {
      hideOverlay();
    }
  }
});

window.addEventListener("keyup", (e) => keys.delete(e.code));

overlayBtn.addEventListener("click", () => {
  if (state === "menu" || state === "gameover") startGame();
  else if (paused) {
    paused = false;
    hideOverlay();
  }
});

window.addEventListener("resize", resize);
function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  const aspect = w / h;
  const viewAspect = VIEW_W / VIEW_H;
  if (aspect > viewAspect) {
    const halfW = (VIEW_H * aspect) / 2;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = VIEW_H / 2;
    camera.bottom = -VIEW_H / 2;
  } else {
    const halfH = VIEW_W / aspect / 2;
    camera.left = -VIEW_W / 2;
    camera.right = VIEW_W / 2;
    camera.top = halfH;
    camera.bottom = -halfH;
  }
  camera.updateProjectionMatrix();
}
resize();

// --- Update loops ---
function updateStars(dt) {
  const pos = starGeo.attributes.position.array;
  for (let i = 0; i < starCount; i++) {
    pos[i * 3 + 1] -= starSpeeds[i] * dt;
    if (pos[i * 3 + 1] < -VIEW_H / 2) {
      pos[i * 3 + 1] = VIEW_H / 2;
      pos[i * 3] = (Math.random() - 0.5) * VIEW_W;
    }
  }
  starGeo.attributes.position.needsUpdate = true;
}

function updatePlayer(dt) {
  let dx = 0;
  if (keys.has("ArrowLeft") || keys.has("KeyA")) dx -= 1;
  if (keys.has("ArrowRight") || keys.has("KeyD")) dx += 1;
  player.position.x += dx * PLAYER_SPEED * dt;
  player.position.x = THREE.MathUtils.clamp(
    player.position.x,
    -VIEW_W / 2 + 0.8,
    VIEW_W / 2 - 0.8
  );

  if (invulnTimer > 0) {
    invulnTimer -= dt;
    player.material.opacity = Math.sin(invulnTimer * 20) > 0 ? 1 : 0.35;
  } else {
    player.material.opacity = 1;
  }

  fireTimer -= dt;
  if ((keys.has("Space") || keys.has("KeyZ")) && fireTimer <= 0) {
    spawnBullet(player.position.x, player.position.y + 0.5, BULLET_SPEED);
    fireTimer = FIRE_COOLDOWN;
  }
}

function updateBullets(dt) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.mesh.position.y += b.vy * dt;
    if (b.mesh.position.y > VIEW_H / 2 + 1) removeBullet(b, bullets);
  }
  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const b = enemyBullets[i];
    b.mesh.position.y += b.vy * dt;
    if (b.mesh.position.y < -VIEW_H / 2 - 1) removeBullet(b, enemyBullets);
  }
}

function updateEnemies(dt) {
  spawnTimer -= dt;
  if (spawnTimer <= 0 && enemies.length < 4 + wave) {
    const roll = Math.random();
    let type = "basic";
    if (wave >= 2 && roll < 0.25) type = "fast";
    if (wave >= 3 && roll > 0.85) type = "tank";
    spawnEnemy(type);
    spawnTimer = Math.max(0.35, 1.2 - wave * 0.08);
  }

  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    e.phase += dt * 2;
    e.sprite.position.y -= e.speed * dt;
    e.sprite.position.x += Math.sin(e.phase) * e.zigzag * dt * 1.5;

    if (
      invulnTimer <= 0 &&
      aabbOverlap(player.position, e.sprite.position, playerHitbox.w, playerHitbox.h, e.w, e.h)
    ) {
      playerHit();
      spawnExplosion(e.sprite.position.x, e.sprite.position.y, 0xff6644);
      removeEnemy(e);
      continue;
    }

    if (Math.random() < e.shootChance * dt * 60) {
      spawnBullet(e.sprite.position.x, e.sprite.position.y - 0.4, -ENEMY_BULLET_SPEED, true);
    }

    if (e.sprite.position.y < -VIEW_H / 2 - 1) {
      removeEnemy(e);
    }
  }
}

function updateCollisions() {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    for (let j = enemies.length - 1; j >= 0; j--) {
      const e = enemies[j];
      if (aabbOverlap(b.mesh.position, e.sprite.position, b.w, b.h, e.w, e.h)) {
        removeBullet(b, bullets);
        e.hp--;
        if (e.hp <= 0) {
          score += e.score;
          waveKills++;
          spawnExplosion(e.sprite.position.x, e.sprite.position.y, e.type === "tank" ? 0x66ff88 : 0xffaa44);
          removeEnemy(e);
          if (waveKills >= waveTarget) nextWave();
        } else {
          spawnExplosion(e.sprite.position.x, e.sprite.position.y, 0xffffff, 6);
        }
        updateHUD();
        break;
      }
    }
  }

  if (invulnTimer > 0) return;

  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const b = enemyBullets[i];
    if (aabbOverlap(b.mesh.position, player.position, b.w, b.h, playerHitbox.w, playerHitbox.h)) {
      removeBullet(b, enemyBullets);
      playerHit();
      break;
    }
  }
}

function playerHit() {
  lives--;
  invulnTimer = INVULN_TIME;
  spawnExplosion(player.position.x, player.position.y, 0x44aaff, 20);
  updateHUD();
  if (lives <= 0) gameOver();
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.vx *= 0.96;
    p.vy *= 0.96;
    p.mesh.material.opacity = p.life / p.maxLife;
    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      particles.splice(i, 1);
    }
  }
}

// --- Main loop ---
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  updateStars(dt);

  if (state === "playing" && !paused) {
    updatePlayer(dt);
    updateBullets(dt);
    updateEnemies(dt);
    updateCollisions();
    updateParticles(dt);
  }

  renderer.render(scene, camera);
}

showOverlay("STAR BLITZ", "Destroy the invaders. Survive the void.", "START GAME");
updateHUD();
animate();
