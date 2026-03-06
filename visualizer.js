// ============================================================
// 3D Music Visualizer
// Morphing mandala sphere with orbiting rings, particles,
// and primary-color lighting - all reactive to music.
// Uses Three.js for WebGL 3D rendering.
// ============================================================

(function () {
    'use strict';

    // ==========================================
    // DOM Elements
    // ==========================================
    var canvas = document.getElementById('visualizer');
    var dropZone = document.getElementById('drop-zone');
    var fileInput = document.getElementById('file-input');
    var volumeSlider = document.getElementById('volume-slider');
    var progressContainer = document.getElementById('progress-container');
    var progressBar = document.getElementById('progress-bar');
    var trackNameEl = document.getElementById('track-name');
    var trackStatus = document.getElementById('track-status');
    var timeDisplay = document.getElementById('time-display');
    var controlsEl = document.getElementById('controls');
    var bannerEl = document.getElementById('banner');
    var playIndicator = document.getElementById('play-indicator');
    var indicatorIcon = document.getElementById('indicator-icon');

    // ==========================================
    // Audio State
    // ==========================================
    var audioContext = null;
    var analyser = null;
    var sourceNode = null;
    var gainNode = null;
    var audioElement = null;
    var isPlaying = false;
    var frequencyData = null;
    var timeDomainData = null;
    // Smoothed copy that fades out when paused
    var smoothedFreq = null;

    // ==========================================
    // Three.js Scene Setup
    // ==========================================
    var scene = new THREE.Scene();
    var camera = new THREE.PerspectiveCamera(
        60, window.innerWidth / window.innerHeight, 0.1, 200
    );
    camera.position.set(0, 0.5, 3.8);
    camera.lookAt(0, 0, 0);

    var renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: true,
        alpha: false
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;

    // ==========================================
    // Lighting (primary colors)
    // ==========================================
    var ambientLight = new THREE.AmbientLight(0x111118, 0.5);
    scene.add(ambientLight);

    // Three point lights: Red, Blue, Yellow - they orbit the sphere
    var redLight = new THREE.PointLight(0xff0000, 3, 12);
    var blueLight = new THREE.PointLight(0x0040ff, 3, 12);
    var yellowLight = new THREE.PointLight(0xffff00, 3, 12);
    scene.add(redLight, blueLight, yellowLight);

    // Small glowing spheres at each light position for visible light sources
    var lightBallGeo = new THREE.SphereGeometry(0.04, 8, 8);
    var redBall = new THREE.Mesh(lightBallGeo, new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    var blueBall = new THREE.Mesh(lightBallGeo, new THREE.MeshBasicMaterial({ color: 0x0040ff }));
    var yellowBall = new THREE.Mesh(lightBallGeo, new THREE.MeshBasicMaterial({ color: 0xffff00 }));
    scene.add(redBall, blueBall, yellowBall);

    // ==========================================
    // Main Sphere (high-poly icosahedron)
    // ==========================================
    var SPHERE_DETAIL = 5; // ~10,000 vertices
    var MANDALA_SYMMETRY = 8;
    var sphereGeo = new THREE.IcosahedronGeometry(1, SPHERE_DETAIL);

    // Store original positions for deformation reference
    var origPositions = new Float32Array(sphereGeo.attributes.position.array);
    var vertexCount = origPositions.length / 3;

    // Pre-compute spherical mapping for each vertex (avoids trig in hot loop)
    var vertexMap = new Array(vertexCount);
    var TWO_PI = Math.PI * 2;
    var segment = TWO_PI / MANDALA_SYMMETRY;

    for (var vi = 0; vi < vertexCount; vi++) {
        var ox = origPositions[vi * 3];
        var oy = origPositions[vi * 3 + 1];
        var oz = origPositions[vi * 3 + 2];
        var r = Math.sqrt(ox * ox + oy * oy + oz * oz);
        var theta = Math.acos(Math.max(-1, Math.min(1, oz / r)));
        var phi = Math.atan2(oy, ox);
        if (phi < 0) phi += TWO_PI;

        // Fold phi into one mandala segment, then mirror for kaleidoscope
        var foldedPhi = phi % segment;
        var mirroredPhi = foldedPhi > segment / 2 ? segment - foldedPhi : foldedPhi;
        var phiNorm = mirroredPhi / (segment / 2); // 0..1
        var thetaNorm = theta / Math.PI;            // 0..1

        // Map to frequency bin (mandala pattern)
        var freqIdx = Math.floor(phiNorm * 35 + thetaNorm * 20) % 256;

        vertexMap[vi] = {
            nx: ox / r,
            ny: oy / r,
            nz: oz / r,
            r: r,
            freqIdx: freqIdx,
            thetaNorm: thetaNorm
        };
    }

    var sphereMat = new THREE.MeshStandardMaterial({
        color: 0x0a0a12,
        roughness: 0.35,
        metalness: 0.7,
        emissive: 0x000000,
        emissiveIntensity: 0
    });
    var sphere = new THREE.Mesh(sphereGeo, sphereMat);
    scene.add(sphere);

    // Wireframe overlay (shares geometry = same deformation automatically)
    var wireMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        wireframe: true,
        transparent: true,
        opacity: 0.07
    });
    var wireSphere = new THREE.Mesh(sphereGeo, wireMat);
    scene.add(wireSphere);

    // ==========================================
    // Inner Glowing Core
    // ==========================================
    var coreGeo = new THREE.SphereGeometry(0.15, 24, 24);
    var coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9
    });
    var core = new THREE.Mesh(coreGeo, coreMat);
    scene.add(core);

    // Core glow (larger, additive)
    var coreGlowGeo = new THREE.SphereGeometry(0.4, 16, 16);
    var coreGlowMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    var coreGlow = new THREE.Mesh(coreGlowGeo, coreGlowMat);
    scene.add(coreGlow);

    // ==========================================
    // Orbiting Torus Rings (one per primary color)
    // ==========================================
    var ringColors = [0xff0000, 0x0040ff, 0xffff00];
    var rings = [];
    for (var ri = 0; ri < 3; ri++) {
        var torusGeo = new THREE.TorusGeometry(1.6 + ri * 0.25, 0.006, 4, 160);
        var torusMat = new THREE.MeshBasicMaterial({
            color: ringColors[ri],
            transparent: true,
            opacity: 0.5,
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });
        var ring = new THREE.Mesh(torusGeo, torusMat);
        // Tilt each ring differently
        if (ri === 0) ring.rotation.x = 0.5;
        if (ri === 1) { ring.rotation.x = 1.2; ring.rotation.z = 0.4; }
        if (ri === 2) { ring.rotation.x = Math.PI / 2; ring.rotation.z = -0.3; }
        scene.add(ring);
        rings.push({ mesh: ring, mat: torusMat, baseRadius: 1.6 + ri * 0.25 });
    }

    // ==========================================
    // Particle Star Field
    // ==========================================
    var STAR_COUNT = 2000;
    var starPositions = new Float32Array(STAR_COUNT * 3);
    var starSizes = new Float32Array(STAR_COUNT);
    for (var si = 0; si < STAR_COUNT; si++) {
        // Random spherical distribution, far from center
        var sr = 8 + Math.random() * 50;
        var stheta = Math.random() * TWO_PI;
        var sphi = Math.acos(2 * Math.random() - 1);
        starPositions[si * 3] = sr * Math.sin(sphi) * Math.cos(stheta);
        starPositions[si * 3 + 1] = sr * Math.sin(sphi) * Math.sin(stheta);
        starPositions[si * 3 + 2] = sr * Math.cos(sphi);
        starSizes[si] = 0.5 + Math.random() * 1.5;
    }
    var starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starGeo.setAttribute('size', new THREE.BufferAttribute(starSizes, 1));
    var starMat = new THREE.PointsMaterial({
        size: 0.12,
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true
    });
    var stars = new THREE.Points(starGeo, starMat);
    scene.add(stars);

    // ==========================================
    // Orbiting Particles (close to sphere)
    // ==========================================
    var ORBIT_PARTICLE_COUNT = 600;
    var orbitParticleData = [];
    var orbitPositions = new Float32Array(ORBIT_PARTICLE_COUNT * 3);
    for (var oi = 0; oi < ORBIT_PARTICLE_COUNT; oi++) {
        var oRadius = 1.3 + Math.random() * 1.2;
        var oAngle = Math.random() * TWO_PI;
        var oY = (Math.random() - 0.5) * 2;
        var oSpeed = 0.002 + Math.random() * 0.008;
        orbitParticleData.push({
            radius: oRadius,
            angle: oAngle,
            y: oY,
            speed: oSpeed,
            colorIdx: Math.floor(Math.random() * 3)
        });
    }
    var orbitGeo = new THREE.BufferGeometry();
    orbitGeo.setAttribute('position', new THREE.BufferAttribute(orbitPositions, 3));
    var orbitMat = new THREE.PointsMaterial({
        size: 0.04,
        color: 0xffffff,
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true
    });
    var orbitParticles = new THREE.Points(orbitGeo, orbitMat);
    scene.add(orbitParticles);

    // ==========================================
    // Animation Timing
    // ==========================================
    var clock = new THREE.Clock();
    var cameraAngle = 0;

    // ==========================================
    // Audio Setup
    // ==========================================
    function initAudio() {
        if (audioContext) return;
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.82;

        gainNode = audioContext.createGain();
        gainNode.gain.value = parseFloat(volumeSlider.value);
        gainNode.connect(audioContext.destination);
        analyser.connect(gainNode);

        frequencyData = new Uint8Array(analyser.frequencyBinCount);
        timeDomainData = new Uint8Array(analyser.frequencyBinCount);
        smoothedFreq = new Float32Array(analyser.frequencyBinCount);
    }

    function loadAudioFile(file) {
        initAudio();

        if (audioElement) {
            audioElement.pause();
            audioElement.removeAttribute('src');
        }
        if (sourceNode) {
            sourceNode.disconnect();
        }

        audioElement = new Audio();
        audioElement.crossOrigin = 'anonymous';
        audioElement.src = URL.createObjectURL(file);

        sourceNode = audioContext.createMediaElementSource(audioElement);
        sourceNode.connect(analyser);

        var name = file.name.replace(/\.[^/.]+$/, '');
        trackNameEl.textContent = name;
        trackStatus.textContent = 'Playing';
        controlsEl.classList.add('visible');
        bannerEl.classList.add('visible');
        dropZone.classList.add('hidden');

        audioElement.addEventListener('timeupdate', updateProgress);
        audioElement.addEventListener('ended', function () {
            isPlaying = false;
            trackStatus.textContent = 'Ended';
        });

        playAudio();
    }

    function playAudio() {
        if (!audioElement) return;
        if (audioContext.state === 'suspended') audioContext.resume();
        audioElement.play();
        isPlaying = true;
        trackStatus.textContent = 'Playing';
    }

    function pauseAudio() {
        if (!audioElement) return;
        audioElement.pause();
        isPlaying = false;
        trackStatus.textContent = 'Paused';
    }

    function togglePlayPause() {
        if (!audioElement) return;
        if (isPlaying) {
            pauseAudio();
            flashIndicator('&#9654;');
        } else {
            playAudio();
            flashIndicator('&#10074;&#10074;');
        }
    }

    function flashIndicator(icon) {
        indicatorIcon.innerHTML = icon;
        playIndicator.classList.add('show');
        setTimeout(function () { playIndicator.classList.remove('show'); }, 400);
    }

    // ==========================================
    // Progress & Time
    // ==========================================
    function updateProgress() {
        if (!audioElement || !audioElement.duration) return;
        var pct = (audioElement.currentTime / audioElement.duration) * 100;
        progressBar.style.width = pct + '%';
        timeDisplay.textContent = formatTime(audioElement.currentTime) + ' / ' + formatTime(audioElement.duration);
    }

    function formatTime(sec) {
        var m = Math.floor(sec / 60);
        var s = Math.floor(sec % 60);
        return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function seekTo(e) {
        if (!audioElement || !audioElement.duration) return;
        var rect = progressContainer.getBoundingClientRect();
        var pct = (e.clientX - rect.left) / rect.width;
        audioElement.currentTime = pct * audioElement.duration;
    }

    // ==========================================
    // Helpers
    // ==========================================
    function getSmoothedAvg(start, end) {
        var sum = 0;
        for (var i = start; i < end; i++) sum += smoothedFreq[i];
        return sum / (end - start);
    }

    // ==========================================
    // Event Listeners
    // ==========================================
    dropZone.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function (e) {
        if (e.target.files[0]) loadAudioFile(e.target.files[0]);
    });

    dropZone.addEventListener('dragover', function (e) {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', function () {
        dropZone.classList.remove('drag-over');
    });
    dropZone.addEventListener('drop', function (e) {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        var file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('audio/')) loadAudioFile(file);
    });

    document.body.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.body.addEventListener('drop', function (e) {
        e.preventDefault();
        var file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('audio/')) loadAudioFile(file);
    });

    // Click canvas to play/pause
    canvas.addEventListener('click', function () {
        if (audioElement) togglePlayPause();
    });

    volumeSlider.addEventListener('input', function () {
        if (gainNode) gainNode.gain.value = parseFloat(this.value);
    });

    progressContainer.addEventListener('click', function (e) {
        e.stopPropagation();
        seekTo(e);
    });

    document.addEventListener('keydown', function (e) {
        if (e.code === 'Space' && audioElement) {
            e.preventDefault();
            togglePlayPause();
        }
    });

    window.addEventListener('resize', function () {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    // ==========================================
    // Main Animation Loop
    // ==========================================
    function animate() {
        requestAnimationFrame(animate);
        var dt = clock.getDelta();
        var elapsed = clock.getElapsedTime();

        // Update smoothed frequency data
        if (frequencyData) {
            analyser.getByteFrequencyData(frequencyData);
            analyser.getByteTimeDomainData(timeDomainData);
            for (var fi = 0; fi < smoothedFreq.length; fi++) {
                if (isPlaying) {
                    smoothedFreq[fi] += (frequencyData[fi] - smoothedFreq[fi]) * 0.25;
                } else {
                    smoothedFreq[fi] *= 0.94; // gentle fade when paused
                }
            }
        }

        var bass = smoothedFreq ? getSmoothedAvg(0, 12) / 255 : 0;
        var mid = smoothedFreq ? getSmoothedAvg(12, 60) / 255 : 0;
        var high = smoothedFreq ? getSmoothedAvg(60, 120) / 255 : 0;
        var overall = (bass + mid + high) / 3;

        // --- Camera: slow orbit ---
        cameraAngle += 0.0015 + bass * 0.003;
        var camRadius = 3.8 - bass * 0.3;
        var camY = 0.5 + Math.sin(elapsed * 0.15) * 0.4;
        camera.position.x = Math.cos(cameraAngle) * camRadius;
        camera.position.z = Math.sin(cameraAngle) * camRadius;
        camera.position.y = camY;
        camera.lookAt(0, 0, 0);

        // --- Sphere deformation ---
        updateSphere(bass, elapsed);

        // Sphere rotation
        sphere.rotation.y += 0.002 + bass * 0.005;
        sphere.rotation.x = Math.sin(elapsed * 0.1) * 0.15;
        wireSphere.rotation.copy(sphere.rotation);

        // Sphere material reactivity
        sphereMat.emissive.setHex(lerpPrimaryHex(elapsed * 0.05));
        sphereMat.emissiveIntensity = 0.1 + overall * 0.6;
        wireMat.opacity = 0.04 + overall * 0.12;

        // --- Inner core ---
        var coreScale = 0.8 + bass * 1.5;
        core.scale.set(coreScale, coreScale, coreScale);
        coreMat.opacity = 0.5 + bass * 0.5;
        core.material.color.setHex(lerpPrimaryHex(elapsed * 0.08 + 0.33));
        var glowScale = coreScale * (1.5 + bass * 2);
        coreGlow.scale.set(glowScale, glowScale, glowScale);
        coreGlowMat.opacity = 0.06 + bass * 0.15;
        coreGlowMat.color.setHex(lerpPrimaryHex(elapsed * 0.08 + 0.33));

        // --- Orbiting lights ---
        var lightDist = 2.5 + mid * 0.5;
        redLight.position.set(
            Math.cos(elapsed * 0.4) * lightDist,
            Math.sin(elapsed * 0.3) * 1.2,
            Math.sin(elapsed * 0.4) * lightDist
        );
        blueLight.position.set(
            Math.cos(elapsed * 0.4 + TWO_PI / 3) * lightDist,
            Math.sin(elapsed * 0.35 + 1) * 1.2,
            Math.sin(elapsed * 0.4 + TWO_PI / 3) * lightDist
        );
        yellowLight.position.set(
            Math.cos(elapsed * 0.4 + TWO_PI * 2 / 3) * lightDist,
            Math.sin(elapsed * 0.25 + 2) * 1.2,
            Math.sin(elapsed * 0.4 + TWO_PI * 2 / 3) * lightDist
        );

        // Light intensity reacts to music
        redLight.intensity = 2 + bass * 6;
        blueLight.intensity = 2 + mid * 6;
        yellowLight.intensity = 2 + high * 6;

        // Light ball positions follow lights
        redBall.position.copy(redLight.position);
        blueBall.position.copy(blueLight.position);
        yellowBall.position.copy(yellowLight.position);

        // --- Torus rings ---
        for (var ri = 0; ri < rings.length; ri++) {
            var ringData = rings[ri];
            var freqBand = ri === 0 ? bass : ri === 1 ? mid : high;
            var rScale = 1 + freqBand * 0.3;
            ringData.mesh.scale.set(rScale, rScale, rScale);
            ringData.mat.opacity = 0.2 + freqBand * 0.6;
            // Rotate each ring
            ringData.mesh.rotation.y += (0.003 + freqBand * 0.01) * (ri % 2 === 0 ? 1 : -1);
        }

        // --- Orbiting particles ---
        updateOrbitParticles(elapsed, bass, mid);

        // --- Stars ---
        stars.rotation.y += 0.0001;
        starMat.opacity = 0.3 + overall * 0.3;

        // --- Render ---
        renderer.render(scene, camera);
    }

    // ==========================================
    // Sphere Mandala Deformation
    // ==========================================
    function updateSphere(bass, elapsed) {
        if (!smoothedFreq) return;

        var positions = sphereGeo.attributes.position.array;
        var maxDisplacement = 0.35 + bass * 0.25;

        for (var i = 0; i < vertexCount; i++) {
            var vm = vertexMap[i];
            var freq = smoothedFreq[vm.freqIdx] / 255;

            // Create layered displacement:
            // - Base pulsing from bass (whole sphere breathes)
            // - Mandala pattern from frequency mapping
            // - Subtle time-based ripple
            var bassPulse = 1 + bass * 0.15;
            var mandala = freq * maxDisplacement;
            var ripple = Math.sin(vm.thetaNorm * 6 + elapsed * 2) * 0.02 * freq;
            var displacement = vm.r * (bassPulse + mandala + ripple);

            positions[i * 3] = vm.nx * displacement;
            positions[i * 3 + 1] = vm.ny * displacement;
            positions[i * 3 + 2] = vm.nz * displacement;
        }

        sphereGeo.attributes.position.needsUpdate = true;
        sphereGeo.computeVertexNormals();
    }

    // ==========================================
    // Orbiting Particles Update
    // ==========================================
    function updateOrbitParticles(elapsed, bass, mid) {
        var positions = orbitGeo.attributes.position.array;
        for (var i = 0; i < ORBIT_PARTICLE_COUNT; i++) {
            var p = orbitParticleData[i];
            p.angle += p.speed * (1 + bass * 3);
            var r = p.radius + Math.sin(elapsed * 0.5 + i) * 0.1 + bass * 0.3;
            positions[i * 3] = Math.cos(p.angle) * r;
            positions[i * 3 + 1] = p.y + Math.sin(elapsed * 0.3 + p.angle) * 0.3;
            positions[i * 3 + 2] = Math.sin(p.angle) * r;
        }
        orbitGeo.attributes.position.needsUpdate = true;
        orbitMat.opacity = 0.3 + mid * 0.5;
        orbitMat.size = 0.03 + bass * 0.06;
    }

    // ==========================================
    // Primary Color Helpers
    // ==========================================
    // Cycle through red -> yellow -> blue -> red based on t (0..1+)
    function lerpPrimaryHex(t) {
        var phase = ((t % 1) + 1) % 1; // normalize to 0..1
        var r, g, b;
        if (phase < 0.333) {
            // Red to Yellow
            var f = phase / 0.333;
            r = 255;
            g = Math.floor(255 * f);
            b = 0;
        } else if (phase < 0.666) {
            // Yellow to Blue
            var f2 = (phase - 0.333) / 0.333;
            r = Math.floor(255 * (1 - f2));
            g = Math.floor(255 * (1 - f2));
            b = Math.floor(255 * f2);
        } else {
            // Blue to Red
            var f3 = (phase - 0.666) / 0.334;
            r = Math.floor(255 * f3);
            g = 0;
            b = Math.floor(255 * (1 - f3));
        }
        return (r << 16) | (g << 8) | b;
    }

    // ==========================================
    // Start
    // ==========================================
    animate();

})();
