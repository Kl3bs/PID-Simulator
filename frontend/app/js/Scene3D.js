/**
 * MÓDULO DE RENDERIZAÇÃO 3D — BANCADA DIDÁTICA DE CONTROLE PID
 * Upgrade Visual High-Craft (Three.js r128):
 * - Pipeline PBR com ACESFilmicToneMapping, sRGBEncoding e sombras dinâmicas de alta densidade
 * - Múltiplas câmeras interativas: Isométrica, Perseguição 3D (Perspective) e Perfil Técnico (2D/3D)
 * - Terreno low-poly multi-bioma com coloração por face, rochas alpinas, pinheiros e carvalhos
 * - Asfalto procedural de alta definição com marcadores métricos pintados a cada 100m e grid de largada
 * - Marcas dinâmicas reais de frenagem/tração (skid marks) geradas pela física do veículo
 * - Pórtico de Meta inteligente com LEDs reativos de status (Aproximação / Na Faixa / Overshoot) e Zona de Acomodação
 * - Carro esportivo esculpido (ExtrudeGeometry), aerofólio, faróis/lanternas de freio reativos e vetores de força 3D
 */
window.Scene3D = {
    scene: null,
    camera: null,
    orthoCamera: null,
    perspCamera: null,
    cameraMode: 'iso', // 'iso' | 'chase' | 'side'
    zoomFactor: 1.0,
    showForceVectors: true,

    renderer: null,
    sunLight: null,
    sunTarget: null,
    skyDome: null,
    cloudsGroup: null,

    carModels: {},
    vectorsGroup: null,
    trackGroup: null,
    groundMesh: null,
    trackMesh: null,
    curbsMesh: null,
    borderLinesMesh: null,
    dashesMesh: null,
    distanceMarkersGroup: null,
    startGridGroup: null,
    fencesGroup: null,
    propsGroup: null,
    finishPortal: null,
    portalLedMeshes: [],
    portalBannerCanvas: null,
    portalBannerTexture: null,
    settlingZoneGroup: null,

    _raf: null,
    _clockTime: 0,
    _lastFrameTime: 0,
    _boundResize: null,
    _boundWheel: null,

    frustumSize: 210,
    currentTerrainMode: 'flat', // 'flat', 'incline', 'decline', 'wave'
    currentSetPoint: 600,
    trackLength: 3200,
    trackWidth: 150,
    segmentCount: 220,

    // Texturas procedurais cacheadas
    _asphaltTexture: null,

    // Sistema de partículas de fumaça / exaustão low-poly
    smokePool: [],
    maxSmokePuffs: 55,
    smokeEmitTimer: 0,

    // Sistema dinâmico de marcas de pneu no asfalto
    skidPool: [],
    maxSkidSegments: 140,
    skidCursor: 0,
    lastSkidX: null,

    init: function(containerId, setPoint = 600) {
        const container = document.getElementById(containerId);
        if (!container) return;

        // Limpa instância anterior caso exista
        if (this._raf) cancelAnimationFrame(this._raf);
        if (this._boundResize) window.removeEventListener('resize', this._boundResize);
        if (this._boundWheel && this.renderer && this.renderer.domElement) {
            this.renderer.domElement.removeEventListener('wheel', this._boundWheel);
        }

        container.innerHTML = '';
        window.ActiveScene = this;
        this.currentSetPoint = setPoint;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x7EC8F2);
        this.scene.fog = new THREE.FogExp2(0x9ED8F6, 0.00024);

        const width = Math.max(container.clientWidth, 300);
        const height = Math.max(container.clientHeight, 200);
        const aspect = width / height;

        // Câmera Ortográfica (Isométrica e Perfil Lateral)
        const effFrustum = this.frustumSize / this.zoomFactor;
        this.orthoCamera = new THREE.OrthographicCamera(
            -effFrustum * aspect / 2, effFrustum * aspect / 2,
            effFrustum / 2, -effFrustum / 2,
            1, 5000
        );
        this.orthoCamera.position.set(45, 275, 195);
        this.orthoCamera.lookAt(65, 10, -8);

        // Câmera Perspectiva (Perseguição 3D)
        this.perspCamera = new THREE.PerspectiveCamera(52, aspect, 2, 4500);
        this.perspCamera.position.set(-110, 62, 0);
        this.perspCamera.lookAt(80, 14, 0);

        this.camera = (this.cameraMode === 'chase') ? this.perspCamera : this.orthoCamera;

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: false,
            powerPreference: 'high-performance'
        });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        if (THREE.sRGBEncoding !== undefined) {
            this.renderer.outputEncoding = THREE.sRGBEncoding;
        }
        if (THREE.ACESFilmicToneMapping !== undefined) {
            this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
            this.renderer.toneMappingExposure = 1.06;
        }
        container.appendChild(this.renderer.domElement);

        this.buildSkyAndClouds();
        this.buildLighting();
        this.buildScenery();
        this.buildCar();
        this.buildForceVectors();
        this.initSmokeParticles();
        this.initDynamicSkidMarks();

        this.updateTargetLine = this.updateTargetLine.bind(this);
        this.updateTransform = this.updateTransform.bind(this);
        this.setTerrainMode = this.setTerrainMode.bind(this);
        this.setCameraMode = this.setCameraMode.bind(this);
        this.toggleForceVectors = this.toggleForceVectors.bind(this);
        this.reset = this.reset.bind(this);

        this._boundResize = this._onResize.bind(this);
        window.addEventListener('resize', this._boundResize);

        // Zoom suave via scroll do mouse na cena 3D
        this._boundWheel = (e) => {
            e.preventDefault();
            const delta = e.deltaY > 0 ? -0.08 : 0.08;
            this.zoomFactor = THREE.MathUtils.clamp(this.zoomFactor + delta, 0.55, 1.85);
            this._updateCameraProjection();
        };
        this.renderer.domElement.addEventListener('wheel', this._boundWheel, { passive: false });

        // ResizeObserver para acompanhar mudanças dinâmicas do layout
        if (window.ResizeObserver) {
            if (this._ro) this._ro.disconnect();
            this._ro = new ResizeObserver(() => this._onResize());
            this._ro.observe(container);
        }

        this._lastFrameTime = performance.now();
        this._renderLoop = this._renderLoop.bind(this);
        this._raf = requestAnimationFrame(this._renderLoop);
    },

    _updateCameraProjection: function() {
        if (!this.renderer) return;
        const container = this.renderer.domElement.parentElement;
        if (!container) return;
        const width = Math.max(container.clientWidth, 100);
        const height = Math.max(container.clientHeight, 100);
        const aspect = width / height;

        if (this.orthoCamera) {
            const baseSize = this.cameraMode === 'side' ? 250 : this.frustumSize;
            const effFrustum = baseSize / this.zoomFactor;
            this.orthoCamera.left = -effFrustum * aspect / 2;
            this.orthoCamera.right = effFrustum * aspect / 2;
            this.orthoCamera.top = effFrustum / 2;
            this.orthoCamera.bottom = -effFrustum / 2;
            this.orthoCamera.updateProjectionMatrix();
        }
        if (this.perspCamera) {
            this.perspCamera.aspect = aspect;
            this.perspCamera.fov = THREE.MathUtils.clamp(54 / Math.sqrt(this.zoomFactor), 34, 72);
            this.perspCamera.updateProjectionMatrix();
        }
    },

    _onResize: function() {
        if (!this.renderer) return;
        const container = this.renderer.domElement.parentElement;
        if (!container) return;
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        this._updateCameraProjection();
        this.renderer.setSize(w, h);
    },

    setCameraMode: function(mode) {
        if (!['iso', 'chase', 'side'].includes(mode)) return;
        this.cameraMode = mode;
        this.camera = (mode === 'chase') ? this.perspCamera : this.orthoCamera;
        if (this.scene && this.scene.fog) {
            this.scene.fog.density = (mode === 'chase') ? 0.00042 : 0.00018;
        }
        this._updateCameraProjection();

        const pos = window.SIM_STATE ? window.SIM_STATE.position : 0;
        this._syncCameraImmediate(pos);
    },

    toggleForceVectors: function(visible) {
        this.showForceVectors = (visible !== undefined) ? Boolean(visible) : !this.showForceVectors;
        if (this.vectorsGroup) {
            this.vectorsGroup.visible = this.showForceVectors;
        }
        return this.showForceVectors;
    },

    _syncCameraImmediate: function(position) {
        const { y } = this.getElevationAndSlope(position);
        if (this.cameraMode === 'chase') {
            this.perspCamera.position.set(position - 118, y + 54, 0);
            this.perspCamera.lookAt(position + 95, y + 14, 0);
        } else if (this.cameraMode === 'side') {
            const targetX = THREE.MathUtils.clamp(position + 55, 60, this.trackLength - 200);
            this.orthoCamera.position.set(targetX, y + 48, 420);
            this.orthoCamera.lookAt(targetX, y + 22, 0);
        } else {
            const targetX = THREE.MathUtils.clamp(position + 45, 60, this.trackLength - 200);
            this.orthoCamera.position.set(targetX, y + 275, 195);
            this.orthoCamera.lookAt(targetX + 20, y + 10, -8);
        }
    },

    /**
     * Domo atmosférico em gradiente suave + nuvens low-poly
     */
    buildSkyAndClouds: function() {
        // Textura vertical de céu ensolarado de laboratório/circuito
        const skyCanvas = document.createElement('canvas');
        skyCanvas.width = 16;
        skyCanvas.height = 256;
        const ctx = skyCanvas.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 0, 256);
        grad.addColorStop(0.0, '#1D6FA5');
        grad.addColorStop(0.38, '#4CA4DE');
        grad.addColorStop(0.72, '#8FD4F7');
        grad.addColorStop(1.0, '#D9F2FF');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 16, 256);

        const skyTex = new THREE.CanvasTexture(skyCanvas);
        if (THREE.sRGBEncoding !== undefined) skyTex.encoding = THREE.sRGBEncoding;

        const skyGeo = new THREE.SphereGeometry(3400, 24, 16);
        const skyMat = new THREE.MeshBasicMaterial({
            map: skyTex,
            side: THREE.BackSide,
            depthWrite: false,
            fog: false
        });
        this.skyDome = new THREE.Mesh(skyGeo, skyMat);
        this.scene.add(this.skyDome);

        // Nuvens low-poly estilizadas flutuando ao fundo
        this.cloudsGroup = new THREE.Group();
        const cloudMat = new THREE.MeshStandardMaterial({
            color: 0xFFFFFF,
            roughness: 0.9,
            metalness: 0.0,
            flatShading: true,
            transparent: true,
            opacity: 0.88
        });
        const puffGeo = new THREE.DodecahedronGeometry(26, 0);

        for (let i = 0; i < 18; i++) {
            const cGroup = new THREE.Group();
            const baseCount = 3 + (i % 3);
            for (let k = 0; k < baseCount; k++) {
                const puff = new THREE.Mesh(puffGeo, cloudMat);
                puff.position.set(
                    (k - baseCount / 2) * 28,
                    Math.sin(k * 1.7) * 6,
                    Math.cos(k * 2.1) * 10
                );
                const s = 0.75 + ((i + k) % 3) * 0.32;
                puff.scale.set(s * 1.4, s * 0.65, s);
                cGroup.add(puff);
            }
            const cx = -300 + i * 210;
            const cy = 220 + (i % 4) * 45;
            const cz = -360 - (i % 3) * 140;
            cGroup.position.set(cx, cy, cz);
            cGroup.userData = { baseX: cx, speed: 3.5 + (i % 4) * 1.4 };
            this.cloudsGroup.add(cGroup);
        }
        this.scene.add(this.cloudsGroup);
    },

    buildLighting: function() {
        // Luz hemisférica rica: azul celeste + rebote quente da vegetação
        const hemiLight = new THREE.HemisphereLight(0xB8E6FF, 0x3D6E24, 0.72);
        this.scene.add(hemiLight);

        // Luz solar direcional com shadow-camera focada no entorno imediato do carro (alta nitidez!)
        this.sunTarget = new THREE.Object3D();
        this.sunTarget.position.set(60, 0, 0);
        this.scene.add(this.sunTarget);

        this.sunLight = new THREE.DirectionalLight(0xFFF6E5, 1.28);
        this.sunLight.position.set(220, 460, 260);
        this.sunLight.target = this.sunTarget;
        this.sunLight.castShadow = true;
        this.sunLight.shadow.mapSize.width = 2048;
        this.sunLight.shadow.mapSize.height = 2048;
        this.sunLight.shadow.camera.left = -360;
        this.sunLight.shadow.camera.right = 360;
        this.sunLight.shadow.camera.top = 280;
        this.sunLight.shadow.camera.bottom = -280;
        this.sunLight.shadow.camera.near = 60;
        this.sunLight.shadow.camera.far = 1200;
        this.sunLight.shadow.bias = -0.0004;
        this.scene.add(this.sunLight);

        // Rim / Fill Light fria oposta para destacar arestas low-poly da carroceria e rochas
        const fillLight = new THREE.DirectionalLight(0x7CC6F2, 0.42);
        fillLight.position.set(-280, 310, -320);
        this.scene.add(fillLight);
    },

    /**
     * Perfil matemático exato de relevo h(x) da pista (100% compatível com PhysicsEngine.js)
     */
    getElevationAndSlope: function(x) {
        let y = 0;
        let slope = 0; // dy/dx

        switch (this.currentTerrainMode) {
            case 'incline': // Aclive (+15°)
                if (x >= 150 && x <= 650) {
                    const progress = (x - 150) / 500;
                    const s = progress * progress * (3 - 2 * progress);
                    const ds = (6 * progress - 6 * progress * progress) / 500;
                    const maxH = 135;
                    y = s * maxH;
                    slope = ds * maxH;
                } else if (x > 650) {
                    y = 135;
                    slope = 0;
                }
                break;

            case 'decline': // Declive (-15°)
                if (x >= 150 && x <= 650) {
                    const progress = (x - 150) / 500;
                    const s = progress * progress * (3 - 2 * progress);
                    const ds = (6 * progress - 6 * progress * progress) / 500;
                    const minH = -110;
                    y = s * minH;
                    slope = ds * minH;
                } else if (x > 650) {
                    y = -110;
                    slope = 0;
                }
                break;

            case 'wave': // Relevo ondulado
                if (x >= 100) {
                    const freq = 0.012;
                    const amp = 40;
                    y = Math.sin((x - 100) * freq) * amp;
                    slope = Math.cos((x - 100) * freq) * freq * amp;
                }
                break;

            case 'flat':
            default:
                y = 0;
                slope = 0;
                break;
        }

        const angle = Math.atan(slope);
        return { y, slope, angle };
    },

    setTerrainMode: function(mode) {
        this.currentTerrainMode = mode;
        this.rebuildTrackGeometry();
        this.clearDynamicSkidMarks();
        if (window.SIM_STATE) {
            window.SIM_STATE.terrainMode = mode;
        }
        this.updateTargetLine(window.SIM_STATE ? window.SIM_STATE.setPoint : this.currentSetPoint);
        if (window.SIM_STATE) {
            this._syncCameraImmediate(window.SIM_STATE.position || 0);
        }
    },

    /**
     * Textura procedural de asfalto com granulação mineral e trilha emborrachada central
     */
    _getAsphaltTexture: function() {
        if (this._asphaltTexture) return this._asphaltTexture;

        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 512;
        const ctx = canvas.getContext('2d');

        // Base cinza-ardósia escuro de asfalto novo
        ctx.fillStyle = '#333B48';
        ctx.fillRect(0, 0, 512, 512);

        // Trilha central levemente mais escura (racing groove)
        const grooveGrad = ctx.createLinearGradient(0, 0, 0, 512);
        grooveGrad.addColorStop(0.0, 'rgba(15, 20, 28, 0.28)');
        grooveGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.02)');
        grooveGrad.addColorStop(0.38, 'rgba(12, 16, 22, 0.22)');
        grooveGrad.addColorStop(0.50, 'rgba(12, 16, 22, 0.28)');
        grooveGrad.addColorStop(0.62, 'rgba(12, 16, 22, 0.22)');
        grooveGrad.addColorStop(0.82, 'rgba(255, 255, 255, 0.02)');
        grooveGrad.addColorStop(1.0, 'rgba(15, 20, 28, 0.28)');
        ctx.fillStyle = grooveGrad;
        ctx.fillRect(0, 0, 512, 512);

        // Granulação fina determinística de agregado asfáltico
        let seed = 1337;
        const rand = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };

        for (let i = 0; i < 9500; i++) {
            const x = rand() * 512;
            const y = rand() * 512;
            const bright = rand() > 0.5;
            ctx.fillStyle = bright ? 'rgba(255,255,255,0.045)' : 'rgba(10,12,16,0.08)';
            ctx.fillRect(x, y, 2, 2);
        }

        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(36, 1);
        if (this.renderer) {
            tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        }
        if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;

        this._asphaltTexture = tex;
        return tex;
    },

    buildScenery: function() {
        this.trackGroup = new THREE.Group();
        this.scene.add(this.trackGroup);

        this.fencesGroup = new THREE.Group();
        this.trackGroup.add(this.fencesGroup);

        this.propsGroup = new THREE.Group();
        this.trackGroup.add(this.propsGroup);

        this.distanceMarkersGroup = new THREE.Group();
        this.trackGroup.add(this.distanceMarkersGroup);

        this.startGridGroup = new THREE.Group();
        this.trackGroup.add(this.startGridGroup);

        this.rebuildTrackGeometry();
        this.buildSettlingZone();
        this.buildFinishPortal();
    },

    rebuildTrackGeometry: function() {
        const toRemove = [
            this.groundMesh, this.trackMesh, this.curbsMesh,
            this.borderLinesMesh, this.dashesMesh
        ];
        toRemove.forEach(mesh => {
            if (mesh) {
                this.trackGroup.remove(mesh);
                if (mesh.geometry) mesh.geometry.dispose();
            }
        });

        [this.fencesGroup, this.propsGroup, this.distanceMarkersGroup, this.startGridGroup].forEach(grp => {
            if (!grp) return;
            while (grp.children.length > 0) {
                grp.remove(grp.children[0]);
            }
        });

        const segments = this.segmentCount;
        const dx = this.trackLength / segments;
        const halfW = this.trackWidth / 2; // 75

        // =====================================================
        // 1. TERRENO LOW-POLY MULTI-BIOMA COM CORES POR FACE
        // =====================================================
        const zGrid = [
            -1200, -900, -680, -500, -360, -250, -165, -112, -halfW - 13,
            -halfW + 4, halfW - 4,
            halfW + 13, 112, 165, 250, 360, 500, 680, 900, 1200
        ];
        const numZ = zGrid.length;
        const gridVertices = [];

        for (let i = 0; i <= segments; i++) {
            const x = i * dx - 340;
            const { y: yBase } = this.getElevationAndSlope(x);
            const row = [];

            for (let j = 0; j < numZ; j++) {
                const z = zGrid[j];
                const absZ = Math.abs(z);
                const dist = absZ - halfW;
                let y = yBase;

                if (absZ <= halfW + 14) {
                    // Leito rebaixado imediatamente sob a pista e zebras
                    y = yBase - 1.2;
                } else if (absZ <= 120) {
                    // Acostamento de cascalho/grama nivelado próximo às cercas
                    y = yBase - 0.3 + Math.sin(x * 0.03 + j) * 1.2;
                } else if (z < 0) {
                    // Colinas e montanhas ao fundo (Z negativo)
                    const hill = Math.pow((dist - 30) / 30, 1.38) * 9.8;
                    const ridge = Math.sin(x * 0.011 + j * 0.95) * 18 + Math.cos(x * 0.023 - j * 0.6) * 11;
                    y = yBase + hill + ridge;
                } else {
                    // Encostas suaves em primeiro plano (Z positivo — não obstruem câmera)
                    const hill = Math.pow((dist - 30) / 48, 1.22) * 4.5;
                    const ridge = Math.sin(x * 0.01 + j * 0.85) * 8;
                    y = yBase + hill + ridge;
                }
                row.push({ x, y, z, dist });
            }
            gridVertices.push(row);
        }

        // Constrói geometria não-indexada para sombreamento facetado rico por triângulo
        const groundPos = [];
        const groundColors = [];

        const cShoulder = new THREE.Color(0xC2B28F); // Cascalho claro de acostamento
        const cGrass1   = new THREE.Color(0x529B35); // Grama vibrante
        const cGrass2   = new THREE.Color(0x43872B); // Grama oliva média
        const cHighland = new THREE.Color(0x64AB3F); // Topo ensolarado
        const cRock     = new THREE.Color(0x74808E); // Escarpa rochosa
        const tmpColor  = new THREE.Color();

        const pushTri = (v1, v2, v3, noiseSeed) => {
            groundPos.push(v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);

            const avgDist = (v1.dist + v2.dist + v3.dist) / 3;
            const dy = Math.max(Math.abs(v1.y - v2.y), Math.abs(v2.y - v3.y), Math.abs(v1.y - v3.y));

            if (avgDist < 36) {
                tmpColor.copy(cShoulder);
            } else if (dy > 34 && avgDist > 160) {
                tmpColor.copy(cRock);
            } else if (avgDist > 260) {
                tmpColor.copy(cHighland);
            } else {
                tmpColor.copy(noiseSeed > 0 ? cGrass1 : cGrass2);
            }

            // Variação orgânica sutil por faceta
            const jitter = (Math.sin(noiseSeed * 12.9898) * 0.03);
            tmpColor.offsetHSL(0, 0, jitter);

            for (let k = 0; k < 3; k++) {
                groundColors.push(tmpColor.r, tmpColor.g, tmpColor.b);
            }
        };

        for (let i = 0; i < segments; i++) {
            for (let j = 0; j < numZ - 1; j++) {
                const a = gridVertices[i][j];
                const b = gridVertices[i][j + 1];
                const c = gridVertices[i + 1][j];
                const d = gridVertices[i + 1][j + 1];

                // Pula o miolo diretamente sob o asfalto para evitar overdraw
                if (a.dist < -5 && b.dist < -5) continue;

                const seed = Math.sin(i * 0.7 + j * 1.3);
                pushTri(a, b, c, seed);
                pushTri(b, d, c, -seed);
            }
        }

        const groundGeo = new THREE.BufferGeometry();
        groundGeo.setAttribute('position', new THREE.Float32BufferAttribute(groundPos, 3));
        groundGeo.setAttribute('color', new THREE.Float32BufferAttribute(groundColors, 3));
        groundGeo.computeVertexNormals();

        const groundMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.9,
            metalness: 0.03,
            flatShading: true
        });
        this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
        this.groundMesh.receiveShadow = true;
        this.trackGroup.add(this.groundMesh);

        // =====================================================
        // 2. PISTA DE ASFALTO COM TEXTURA PROCEDURAL E UVs
        // =====================================================
        const roadPos = [];
        const roadNorm = [];
        const roadUv = [];
        const roadIdx = [];

        for (let i = 0; i <= segments; i++) {
            const x = i * dx - 340;
            const { y, slope } = this.getElevationAndSlope(x);
            const nx = -slope;
            const ny = 1;
            const len = Math.hypot(nx, ny);
            const u = (x + 340) / 90;

            roadPos.push(x, y + 0.12, -halfW);
            roadNorm.push(nx / len, ny / len, 0);
            roadUv.push(u, 0);

            roadPos.push(x, y + 0.12, halfW);
            roadNorm.push(nx / len, ny / len, 0);
            roadUv.push(u, 1);

            if (i < segments) {
                const a = i * 2;
                const b = i * 2 + 1;
                const c = (i + 1) * 2;
                const d = (i + 1) * 2 + 1;
                roadIdx.push(a, c, b, b, c, d);
            }
        }

        const roadGeo = new THREE.BufferGeometry();
        roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
        roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
        roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUv, 2));
        roadGeo.setIndex(roadIdx);

        const roadMat = new THREE.MeshStandardMaterial({
            map: this._getAsphaltTexture(),
            roughness: 0.84,
            metalness: 0.08
        });
        this.trackMesh = new THREE.Mesh(roadGeo, roadMat);
        this.trackMesh.receiveShadow = true;
        this.trackGroup.add(this.trackMesh);

        // =====================================================
        // 3. ZEBRAS (CURBS) 3D CHANFRADAS VERMELHAS E BRANCAS
        // =====================================================
        const curbWidth = 12.5;
        const curbHeight = 2.0;
        const curbPos = [];
        const curbColors = [];
        const curbIdx = [];
        let curbVCount = 0;

        const redCol = new THREE.Color(0xE12D39);
        const whiteCol = new THREE.Color(0xF8FAFC);

        const addQuad = (p0, p1, p2, p3, col) => {
            const base = curbVCount;
            curbPos.push(
                p0[0], p0[1], p0[2],
                p1[0], p1[1], p1[2],
                p2[0], p2[1], p2[2],
                p3[0], p3[1], p3[2]
            );
            for (let k = 0; k < 4; k++) curbColors.push(col.r, col.g, col.b);
            curbIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
            curbVCount += 4;
        };

        for (let i = 0; i < segments; i++) {
            const x0 = i * dx - 340;
            const x1 = (i + 1) * dx - 340;
            const y0 = this.getElevationAndSlope(x0).y;
            const y1 = this.getElevationAndSlope(x1).y;

            const isRed = Math.floor((x0 + 400) / 20) % 2 === 0;
            const col = isRed ? redCol : whiteCol;

            // Zebra Esquerda (Z negativo) - rampa + topo
            addQuad(
                [x0, y0 + 0.16, -halfW],
                [x1, y1 + 0.16, -halfW],
                [x0, y0 + curbHeight, -halfW - curbWidth * 0.75],
                [x1, y1 + curbHeight, -halfW - curbWidth * 0.75],
                col
            );
            addQuad(
                [x0, y0 + curbHeight, -halfW - curbWidth * 0.75],
                [x1, y1 + curbHeight, -halfW - curbWidth * 0.75],
                [x0, y0 + 0.2, -halfW - curbWidth],
                [x1, y1 + 0.2, -halfW - curbWidth],
                col
            );

            // Zebra Direita (Z positivo)
            addQuad(
                [x0, y0 + 0.16, halfW],
                [x0, y0 + curbHeight, halfW + curbWidth * 0.75],
                [x1, y1 + 0.16, halfW],
                [x1, y1 + curbHeight, halfW + curbWidth * 0.75],
                col
            );
            addQuad(
                [x0, y0 + curbHeight, halfW + curbWidth * 0.75],
                [x0, y0 + 0.2, halfW + curbWidth],
                [x1, y1 + curbHeight, halfW + curbWidth * 0.75],
                [x1, y1 + 0.2, halfW + curbWidth],
                col
            );
        }

        const curbGeo = new THREE.BufferGeometry();
        curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPos, 3));
        curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbColors, 3));
        curbGeo.setIndex(curbIdx);
        curbGeo.computeVertexNormals();

        const curbMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.62,
            metalness: 0.06,
            flatShading: true
        });
        this.curbsMesh = new THREE.Mesh(curbGeo, curbMat);
        this.curbsMesh.castShadow = true;
        this.curbsMesh.receiveShadow = true;
        this.trackGroup.add(this.curbsMesh);

        // =====================================================
        // 4. FAIXAS BRANCAS LATERAIS E TRAÇOS CENTRAIS EM MALHA 3D
        // =====================================================
        const linePos = [];
        const lineIdx = [];
        const lWidth = 2.8;
        let lCount = 0;

        for (let i = 0; i < segments; i++) {
            const x0 = i * dx - 340;
            const x1 = (i + 1) * dx - 340;
            const y0 = this.getElevationAndSlope(x0).y + 0.24;
            const y1 = this.getElevationAndSlope(x1).y + 0.24;

            // Linha contínua esquerda
            const bL = lCount;
            linePos.push(
                x0, y0, -halfW + 3.2,
                x0, y0, -halfW + 3.2 + lWidth,
                x1, y1, -halfW + 3.2,
                x1, y1, -halfW + 3.2 + lWidth
            );
            lineIdx.push(bL, bL + 2, bL + 1, bL + 1, bL + 2, bL + 3);
            lCount += 4;

            // Linha contínua direita
            const bR = lCount;
            linePos.push(
                x0, y0, halfW - 3.2 - lWidth,
                x0, y0, halfW - 3.2,
                x1, y1, halfW - 3.2 - lWidth,
                x1, y1, halfW - 3.2
            );
            lineIdx.push(bR, bR + 1, bR + 2, bR + 1, bR + 3, bR + 2);
            lCount += 4;

            // Faixa central tracejada em geometria real (visível em qualquer GPU/WebGL!)
            if (i % 2 === 0) {
                const bC = lCount;
                linePos.push(
                    x0, y0 + 0.02, -1.3,
                    x0, y0 + 0.02, 1.3,
                    x1, y1 + 0.02, -1.3,
                    x1, y1 + 0.02, 1.3
                );
                lineIdx.push(bC, bC + 1, bC + 2, bC + 1, bC + 3, bC + 2);
                lCount += 4;
            }
        }

        const linesGeo = new THREE.BufferGeometry();
        linesGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
        linesGeo.setIndex(lineIdx);
        const linesMat = new THREE.MeshBasicMaterial({
            color: 0xF1F5F9,
            transparent: true,
            opacity: 0.92
        });
        this.borderLinesMesh = new THREE.Mesh(linesGeo, linesMat);
        this.trackGroup.add(this.borderLinesMesh);

        // =====================================================
        // 5. GRID DE LARGADA (0m) + MARCADORES MÉTRICOS (100m..1000m)
        // =====================================================
        this.buildStartGrid();
        this.buildDistanceMarkers();

        // =====================================================
        // 6. GUARDRAILS / CERCAS + VEGETAÇÃO E ROCHAS
        // =====================================================
        this.buildFences();
        this.buildVegetationAndRocks();
    },

    /**
     * Grid de largada em x = 0m
     */
    buildStartGrid: function() {
        const { y, angle } = this.getElevationAndSlope(0);
        const group = new THREE.Group();
        group.position.set(0, y, 0);
        group.rotation.z = angle;

        // Faixa de largada branca + colchete do carro em x = 0
        const startCanvas = document.createElement('canvas');
        startCanvas.width = 256;
        startCanvas.height = 512;
        const ctx = startCanvas.getContext('2d');
        ctx.clearRect(0, 0, 256, 512);

        // Linha de zero absoluto (x = 0)
        ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
        ctx.fillRect(195, 16, 12, 480);

        // Colchete do box de largada
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.95)';
        ctx.lineWidth = 8;
        ctx.strokeRect(45, 186, 140, 140);

        ctx.save();
        ctx.translate(115, 256);
        ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
        ctx.font = '700 32px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('START 0m', 0, 0);
        ctx.restore();

        const tex = new THREE.CanvasTexture(startCanvas);
        if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(58, this.trackWidth - 14), mat);
        plane.rotation.x = -Math.PI / 2;
        plane.position.set(-16, 0.34, 0);
        group.add(plane);

        // Totens laterais de largada (x = 0)
        const pylonGeo = new THREE.BoxGeometry(4, 28, 4);
        const pylonMat = new THREE.MeshStandardMaterial({ color: 0x1E293B, roughness: 0.4, metalness: 0.5 });
        const lightMat = new THREE.MeshStandardMaterial({
            color: 0x22C55E,
            emissive: 0x22C55E,
            emissiveIntensity: 0.9
        });
        [-this.trackWidth / 2 - 15, this.trackWidth / 2 + 15].forEach(zPos => {
            const p = new THREE.Mesh(pylonGeo, pylonMat);
            p.position.set(0, 14, zPos);
            p.castShadow = true;
            group.add(p);

            const beacon = new THREE.Mesh(new THREE.BoxGeometry(4.6, 5, 4.6), lightMat);
            beacon.position.set(0, 26, zPos);
            group.add(beacon);
        });

        this.startGridGroup.add(group);
    },

    /**
     * Marcadores didáticos de distância a cada 100m pintados no asfalto + placas laterais
     */
    buildDistanceMarkers: function() {
        const postMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.6, metalness: 0.4 });
        const postGeo = new THREE.CylinderGeometry(0.9, 0.9, 14, 6);

        for (let dist = 100; dist <= 1200; dist += 100) {
            const { y, angle } = this.getElevationAndSlope(dist);
            const mGroup = new THREE.Group();
            mGroup.position.set(dist, y, 0);
            mGroup.rotation.z = angle;

            // Pintura no asfalto
            const c = document.createElement('canvas');
            c.width = 128;
            c.height = 256;
            const ctx = c.getContext('2d');

            // Traços transversais discretos nas bordas da pista
            ctx.fillStyle = 'rgba(248, 250, 252, 0.38)';
            ctx.fillRect(58, 8, 8, 42);
            ctx.fillRect(58, 206, 8, 42);

            // Texto métrico pintado no asfalto
            ctx.save();
            ctx.translate(62, 68);
            ctx.rotate(-Math.PI / 2);
            ctx.fillStyle = 'rgba(248, 250, 252, 0.52)';
            ctx.font = '700 28px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`${dist}m`, 0, 0);
            ctx.restore();

            const tex = new THREE.CanvasTexture(c);
            const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
            const decal = new THREE.Mesh(new THREE.PlaneGeometry(34, this.trackWidth - 18), mat);
            decal.rotation.x = -Math.PI / 2;
            decal.position.y = 0.28;
            mGroup.add(decal);

            // Placa quilométrica/métrica na margem norte (-Z)
            const signCanvas = document.createElement('canvas');
            signCanvas.width = 128;
            signCanvas.height = 64;
            const sCtx = signCanvas.getContext('2d');
            sCtx.fillStyle = '#0F172A';
            sCtx.fillRect(0, 0, 128, 64);
            sCtx.strokeStyle = '#F97316';
            sCtx.lineWidth = 5;
            sCtx.strokeRect(3, 3, 122, 58);
            sCtx.fillStyle = '#F8FAFC';
            sCtx.font = '700 28px "JetBrains Mono", monospace';
            sCtx.textAlign = 'center';
            sCtx.textBaseline = 'middle';
            sCtx.fillText(`${dist}m`, 64, 33);

            const signTex = new THREE.CanvasTexture(signCanvas);
            if (THREE.sRGBEncoding !== undefined) signTex.encoding = THREE.sRGBEncoding;

            const zBoard = -this.trackWidth / 2 - 17;
            const post = new THREE.Mesh(postGeo, postMat);
            post.position.set(0, 7, zBoard);
            post.castShadow = true;
            mGroup.add(post);

            const board = new THREE.Mesh(
                new THREE.BoxGeometry(13, 6.8, 1.0),
                new THREE.MeshBasicMaterial({ map: signTex })
            );
            board.position.set(0, 15, zBoard);
            board.rotation.y = 0.25;
            mGroup.add(board);

            this.distanceMarkersGroup.add(mGroup);
        }
    },

    /**
     * Cercas brancas com refletores laranja de segurança ao longo da pista
     */
    buildFences: function() {
        const fenceMat = new THREE.MeshStandardMaterial({
            color: 0xF8FAFC,
            roughness: 0.48,
            metalness: 0.1,
            flatShading: true
        });
        const reflectorMat = new THREE.MeshStandardMaterial({
            color: 0xF97316,
            emissive: 0xF97316,
            emissiveIntensity: 0.45,
            roughness: 0.3
        });

        const postGeo = new THREE.BoxGeometry(2.4, 17, 2.4);
        const reflGeo = new THREE.BoxGeometry(2.6, 2.2, 2.6);
        const railGeo = new THREE.BoxGeometry(36, 1.9, 1.2);

        const zOffsets = [-this.trackWidth / 2 - 24, this.trackWidth / 2 + 24];
        const step = 36;

        zOffsets.forEach((zOffset, sideIdx) => {
            for (let x = -300; x <= this.trackLength - 220; x += step) {
                const { y } = this.getElevationAndSlope(x);

                const post = new THREE.Mesh(postGeo, fenceMat);
                post.position.set(x, y + 8.5, zOffset);
                post.castShadow = true;
                post.receiveShadow = true;
                this.fencesGroup.add(post);

                // Refletor âmbar no topo a cada 2 postes
                if (Math.abs(Math.round(x / step)) % 2 === 0) {
                    const refl = new THREE.Mesh(reflGeo, reflectorMat);
                    refl.position.set(x, y + 16.2, zOffset);
                    this.fencesGroup.add(refl);
                }

                if (x + step <= this.trackLength - 220) {
                    const nextElev = this.getElevationAndSlope(x + step);
                    const avgY = (y + nextElev.y) / 2;
                    const angle = Math.atan2(nextElev.y - y, step);

                    const rail1 = new THREE.Mesh(railGeo, fenceMat);
                    rail1.position.set(x + step / 2, avgY + 6.2, zOffset);
                    rail1.rotation.z = angle;
                    rail1.castShadow = true;
                    this.fencesGroup.add(rail1);

                    const rail2 = new THREE.Mesh(railGeo, fenceMat);
                    rail2.position.set(x + step / 2, avgY + 12.4, zOffset);
                    rail2.rotation.z = angle;
                    rail2.castShadow = true;
                    this.fencesGroup.add(rail2);
                }
            }
        });
    },

    /**
     * Vegetação rica (pinheiros em camadas + carvalhos low-poly) e aglomerados de granito
     */
    buildVegetationAndRocks: function() {
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5C3A21, roughness: 0.9, flatShading: true });
        const pineMat1 = new THREE.MeshStandardMaterial({ color: 0x2D6E32, roughness: 0.82, flatShading: true });
        const pineMat2 = new THREE.MeshStandardMaterial({ color: 0x3A883D, roughness: 0.82, flatShading: true });
        const oakMat1  = new THREE.MeshStandardMaterial({ color: 0x4E9E34, roughness: 0.82, flatShading: true });
        const oakMat2  = new THREE.MeshStandardMaterial({ color: 0x67B840, roughness: 0.80, flatShading: true });
        const rockMat  = new THREE.MeshStandardMaterial({
            color: 0x7E8A97,
            roughness: 0.86,
            metalness: 0.06,
            flatShading: true
        });

        const trunkGeo = new THREE.CylinderGeometry(1.8, 3.0, 18, 6);
        const coneGeo1 = new THREE.ConeGeometry(15, 24, 7);
        const coneGeo2 = new THREE.ConeGeometry(11.5, 20, 7);
        const coneGeo3 = new THREE.ConeGeometry(8, 16, 7);
        const crownGeo1 = new THREE.DodecahedronGeometry(13.5, 0);
        const crownGeo2 = new THREE.DodecahedronGeometry(9.5, 0);

        let treeIdx = 0;
        for (let x = -240; x <= this.trackLength - 220; x += 95) {
            treeIdx++;
            const zBack = -(this.trackWidth / 2 + 58 + (Math.abs(Math.sin(x * 0.023)) * 85));
            const { y: baseY } = this.getElevationAndSlope(x);
            const dist = Math.abs(zBack) - this.trackWidth / 2;
            const hillY = baseY + Math.max(0, Math.pow(Math.max(0, dist - 30) / 30, 1.38) * 9.8) + 6;

            const treeGroup = new THREE.Group();
            const scale = 0.85 + (treeIdx % 4) * 0.14;
            treeGroup.position.set(x + Math.sin(x * 0.13) * 16, hillY, zBack);
            treeGroup.scale.setScalar(scale);

            const trunk = new THREE.Mesh(trunkGeo, trunkMat);
            trunk.position.y = 8;
            trunk.castShadow = true;
            treeGroup.add(trunk);

            if (treeIdx % 2 === 0) {
                // Pinheiro Alpino em 3 camadas
                const c1 = new THREE.Mesh(coneGeo1, pineMat1);
                c1.position.y = 21;
                c1.castShadow = true;
                const c2 = new THREE.Mesh(coneGeo2, pineMat2);
                c2.position.y = 32;
                c2.castShadow = true;
                const c3 = new THREE.Mesh(coneGeo3, pineMat1);
                c3.position.y = 41;
                c3.castShadow = true;
                treeGroup.add(c1, c2, c3);
            } else {
                // Carvalho Low-Poly frondoso
                const f1 = new THREE.Mesh(crownGeo1, oakMat1);
                f1.position.y = 23;
                f1.scale.set(1.05, 1.12, 1.05);
                f1.castShadow = true;
                const f2 = new THREE.Mesh(crownGeo2, oakMat2);
                f2.position.set(4, 31, 2);
                f2.castShadow = true;
                treeGroup.add(f1, f2);
            }

            this.propsGroup.add(treeGroup);
        }

        // Aglomerados de rochas facetadas nas margens
        const rockGeo = new THREE.DodecahedronGeometry(7.2, 0);
        const rockClusters = [
            { cx: 55, cz: -116, count: 6 },
            { cx: 280, cz: 118, count: 5 },
            { cx: 520, cz: -118, count: 7 },
            { cx: 820, cz: 120, count: 6 },
            { cx: 1180, cz: -115, count: 7 },
            { cx: 1620, cz: 118, count: 6 },
            { cx: 2150, cz: -118, count: 7 }
        ];

        rockClusters.forEach(cluster => {
            const { y: baseY } = this.getElevationAndSlope(cluster.cx);
            for (let k = 0; k < cluster.count; k++) {
                const rock = new THREE.Mesh(rockGeo, rockMat);
                const ox = Math.sin(k * 1.9) * 22;
                const oz = Math.cos(k * 1.5) * 14;
                const s = 0.58 + Math.abs(Math.sin(k * 2.3)) * 0.85;

                rock.position.set(cluster.cx + ox, baseY + 2.8 * s, cluster.cz + oz);
                rock.scale.set(s * 1.2, s * 0.82, s * 1.08);
                rock.rotation.set(k * 0.7, k * 1.2, k * 0.4);
                rock.castShadow = true;
                rock.receiveShadow = true;
                this.propsGroup.add(rock);
            }
        });
    },

    /**
     * Zona visual de acomodação (±4% em torno do Setpoint) projetada no asfalto
     */
    buildSettlingZone: function() {
        if (this.settlingZoneGroup) {
            this.trackGroup.remove(this.settlingZoneGroup);
        }
        this.settlingZoneGroup = new THREE.Group();

        // Tapete translúcido esmeralda/ciano indicando faixa de estabilização
        const zoneMat = new THREE.MeshBasicMaterial({
            color: 0x10B981,
            transparent: true,
            opacity: 0.14,
            depthWrite: false
        });
        const zoneMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, this.trackWidth - 10), zoneMat);
        zoneMesh.rotation.x = -Math.PI / 2;
        zoneMesh.position.y = 0.26;
        zoneMesh.name = 'zoneFill';
        this.settlingZoneGroup.add(zoneMesh);

        // Bordas tracejadas de entrada e saída da tolerância
        const edgeMat = new THREE.MeshBasicMaterial({
            color: 0x34D399,
            transparent: true,
            opacity: 0.55,
            depthWrite: false
        });
        const edgeGeo = new THREE.PlaneGeometry(1.4, this.trackWidth - 10);
        const edgeMin = new THREE.Mesh(edgeGeo, edgeMat);
        edgeMin.rotation.x = -Math.PI / 2;
        edgeMin.position.y = 0.29;
        edgeMin.name = 'edgeMin';

        const edgeMax = new THREE.Mesh(edgeGeo, edgeMat);
        edgeMax.rotation.x = -Math.PI / 2;
        edgeMax.position.y = 0.29;
        edgeMax.name = 'edgeMax';

        this.settlingZoneGroup.add(edgeMin, edgeMax);
        this.trackGroup.add(this.settlingZoneGroup);
    },

    /**
     * Pórtico de Meta / Setpoint de Engenharia com LEDs de Status e Placa Dinâmica Dupla-Face
     */
    buildFinishPortal: function() {
        this.finishPortal = new THREE.Group();
        this.portalLedMeshes = [];

        const carbonMat = new THREE.MeshStandardMaterial({
            color: 0x1E293B,
            roughness: 0.38,
            metalness: 0.65,
            flatShading: true
        });
        const silverMat = new THREE.MeshStandardMaterial({
            color: 0xE2E8F0,
            roughness: 0.32,
            metalness: 0.55,
            flatShading: true
        });
        const accentMat = new THREE.MeshStandardMaterial({
            color: 0xF97316,
            roughness: 0.35,
            metalness: 0.25
        });
        const ledMat = new THREE.MeshStandardMaterial({
            color: 0x00F2FE,
            emissive: 0x00F2FE,
            emissiveIntensity: 0.95,
            roughness: 0.2
        });

        const zPillar = this.trackWidth / 2 + 5.5;

        // Pilares treliçados duplos de cada lado
        [-zPillar, zPillar].forEach(z => {
            const base = new THREE.Mesh(new THREE.BoxGeometry(11, 5, 11), carbonMat);
            base.position.set(0, 2.5, z);
            base.castShadow = true;
            this.finishPortal.add(base);

            const col = new THREE.Mesh(new THREE.BoxGeometry(6.8, 82, 6.8), carbonMat);
            col.position.set(0, 43, z);
            col.castShadow = true;
            this.finishPortal.add(col);

            // Anéis laranja + fita vertical de LED reativo
            [20, 42, 64].forEach(yPos => {
                const collar = new THREE.Mesh(new THREE.BoxGeometry(7.6, 4.2, 7.6), accentMat);
                collar.position.set(0, yPos, z);
                this.finishPortal.add(collar);
            });

            const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(7.4, 70, 1.8), ledMat);
            ledStrip.position.set(0, 43, z > 0 ? z - 3.6 : z + 3.6);
            this.finishPortal.add(ledStrip);
            this.portalLedMeshes.push(ledStrip);
        });

        // Viga superior estrutural + barra de LED horizontal
        const beam = new THREE.Mesh(new THREE.BoxGeometry(11, 15, this.trackWidth + 24), carbonMat);
        beam.position.set(0, 82, 0);
        beam.castShadow = true;
        this.finishPortal.add(beam);

        const topTrim = new THREE.Mesh(new THREE.BoxGeometry(11.6, 2.2, this.trackWidth + 25), silverMat);
        topTrim.position.set(0, 90, 0);
        this.finishPortal.add(topTrim);

        const topLed = new THREE.Mesh(new THREE.BoxGeometry(11.8, 1.8, this.trackWidth + 10), ledMat);
        topLed.position.set(0, 74.2, 0);
        this.finishPortal.add(topLed);
        this.portalLedMeshes.push(topLed);

        // Placa LED dinâmica (frente e verso + topo inclinado legível na câmera isométrica!)
        this.portalBannerCanvas = document.createElement('canvas');
        this.portalBannerCanvas.width = 1024;
        this.portalBannerCanvas.height = 192;
        this.portalBannerTexture = new THREE.CanvasTexture(this.portalBannerCanvas);
        if (THREE.sRGBEncoding !== undefined) {
            this.portalBannerTexture.encoding = THREE.sRGBEncoding;
        }
        this._drawPortalBannerText(this.currentSetPoint, 'SETPOINT ALVO');

        const bannerMat = new THREE.MeshBasicMaterial({ map: this.portalBannerTexture });
        const bannerGeo = new THREE.PlaneGeometry(this.trackWidth - 6, 13.5);

        // Face frontal (-X, voltada para a largada)
        const bannerFront = new THREE.Mesh(bannerGeo, bannerMat);
        bannerFront.position.set(-5.7, 82, 0);
        bannerFront.rotation.y = -Math.PI / 2;
        this.finishPortal.add(bannerFront);

        // Face traseira (+X)
        const bannerBack = new THREE.Mesh(bannerGeo, bannerMat);
        bannerBack.position.set(5.7, 82, 0);
        bannerBack.rotation.y = Math.PI / 2;
        this.finishPortal.add(bannerBack);

        // Painel superior levemente inclinado para leitura cristalina na câmera isométrica
        const bannerTop = new THREE.Mesh(new THREE.PlaneGeometry(this.trackWidth - 18, 12), bannerMat);
        bannerTop.position.set(0, 91.4, 0);
        bannerTop.rotation.x = -Math.PI / 2;
        bannerTop.rotation.z = -Math.PI / 2;
        this.finishPortal.add(bannerTop);

        // Faixa quadriculada de alta definição + linha laser de Setpoint no asfalto
        const fCanvas = document.createElement('canvas');
        fCanvas.width = 128;
        fCanvas.height = 512;
        const fCtx = fCanvas.getContext('2d');
        const cSize = 32;
        for (let x = 0; x < 128; x += cSize) {
            for (let y = 0; y < 512; y += cSize) {
                fCtx.fillStyle = (Math.floor(x / cSize) + Math.floor(y / cSize)) % 2 === 0 ? '#F8FAFC' : '#0F172A';
                fCtx.fillRect(x, y, cSize, cSize);
            }
        }
        // Linha central exata do setpoint em laranja vibrante
        fCtx.fillStyle = '#F97316';
        fCtx.fillRect(58, 0, 12, 512);

        const fTex = new THREE.CanvasTexture(fCanvas);
        if (THREE.sRGBEncoding !== undefined) fTex.encoding = THREE.sRGBEncoding;
        const floorLine = new THREE.Mesh(
            new THREE.PlaneGeometry(15, this.trackWidth),
            new THREE.MeshBasicMaterial({ map: fTex, transparent: true, opacity: 0.96 })
        );
        floorLine.rotation.x = -Math.PI / 2;
        floorLine.position.y = 0.36;
        this.finishPortal.add(floorLine);

        this.trackGroup.add(this.finishPortal);
        this.updateTargetLine(window.SIM_STATE ? window.SIM_STATE.setPoint : this.currentSetPoint);
    },

    _drawPortalBannerText: function(spVal, statusLabel = 'META') {
        if (!this.portalBannerCanvas) return;
        const ctx = this.portalBannerCanvas.getContext('2d');
        ctx.fillStyle = '#090D16';
        ctx.fillRect(0, 0, 1024, 192);

        // Padrão quadriculado esportivo nas extremidades
        const sq = 24;
        for (let x = 0; x < 144; x += sq) {
            for (let y = 0; y < 192; y += sq) {
                const even = ((x / sq) + (y / sq)) % 2 === 0;
                ctx.fillStyle = even ? '#F8FAFC' : '#1E293B';
                ctx.fillRect(x, y, sq, sq);
                ctx.fillRect(1024 - 144 + x, y, sq, sq);
            }
        }

        ctx.strokeStyle = 'rgba(249, 115, 22, 0.7)';
        ctx.lineWidth = 4;
        ctx.strokeRect(148, 8, 728, 176);

        ctx.fillStyle = '#F97316';
        ctx.font = '800 34px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(statusLabel, 512, 58);

        ctx.fillStyle = '#F8FAFC';
        ctx.font = '800 72px "JetBrains Mono", monospace';
        ctx.fillText(`r(t) = ${Math.round(spVal)} m`, 512, 132);

        if (this.portalBannerTexture) {
            this.portalBannerTexture.needsUpdate = true;
        }
    },

    /**
     * Carro Esportivo / Protótipo de Telemetria Esculpido em 3D
     */
    buildCar: function() {
        this.carModels.group = new THREE.Group();
        this.scene.add(this.carModels.group);

        // Sub-grupo para suspensão (pitch & roll suaves separados da inclinação da pista)
        this.carModels.bodyPivot = new THREE.Group();
        this.carModels.group.add(this.carModels.bodyPivot);

        const bodyMat = new THREE.MeshStandardMaterial({
            color: 0xEA580C, // Laranja McLaren/Papaya vibrante
            roughness: 0.26,
            metalness: 0.34,
            flatShading: true
        });
        const accentDarkMat = new THREE.MeshStandardMaterial({
            color: 0x181E29, // Fibra de carbono fosca
            roughness: 0.55,
            metalness: 0.35,
            flatShading: true
        });
        const stripeMat = new THREE.MeshStandardMaterial({
            color: 0xF8FAFC,
            roughness: 0.3,
            metalness: 0.2
        });
        const glassMat = new THREE.MeshStandardMaterial({
            color: 0x1E3A5F,
            roughness: 0.12,
            metalness: 0.78,
            flatShading: true
        });
        const chromeMat = new THREE.MeshStandardMaterial({
            color: 0xE2E8F0,
            roughness: 0.18,
            metalness: 0.88
        });

        const centerZOnly = (geo) => {
            geo.computeBoundingBox();
            const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
            geo.translate(0, 0, -cz);
            return geo;
        };

        // 1. Carroceria inferior esculpida (cintura aerodinâmica em cunha)
        const lowerShape = new THREE.Shape();
        lowerShape.moveTo(-26.5, 4.8);
        lowerShape.lineTo(25.5, 4.5);   // Assoalho
        lowerShape.lineTo(28.2, 6.0);   // Bico / splitter
        lowerShape.lineTo(27.4, 10.4);  // Grade frontal
        lowerShape.lineTo(16.5, 13.4);  // Capô dianteiro
        lowerShape.lineTo(7.5, 14.3);   // Base do para-brisa
        lowerShape.lineTo(-18.5, 14.6); // Linha de cintura lateral
        lowerShape.lineTo(-27.2, 13.8); // Deck traseiro elevado
        lowerShape.lineTo(-27.5, 6.8);  // Traseira / difusor
        lowerShape.closePath();

        const hullGeo = centerZOnly(new THREE.ExtrudeGeometry(lowerShape, {
            steps: 1,
            depth: 24.4,
            bevelEnabled: true,
            bevelThickness: 1.8,
            bevelSize: 1.0,
            bevelSegments: 2
        }));
        const hull = new THREE.Mesh(hullGeo, bodyMat);
        hull.castShadow = true;
        hull.receiveShadow = true;
        this.carModels.bodyPivot.add(hull);

        // 2. Cabine / Greenhouse envidraçada panorâmica (visível em 360°)
        const glassShape = new THREE.Shape();
        glassShape.moveTo(8.2, 14.0);
        glassShape.lineTo(-0.5, 22.0);  // Para-brisa inclinado
        glassShape.lineTo(-13.5, 21.8); // Linha superior dos vidros
        glassShape.lineTo(-24.2, 14.2); // Vigia fastback traseira
        glassShape.closePath();

        const glassGeo = centerZOnly(new THREE.ExtrudeGeometry(glassShape, {
            steps: 1,
            depth: 20.6,
            bevelEnabled: true,
            bevelThickness: 1.2,
            bevelSize: 0.6,
            bevelSegments: 2
        }));
        const cabinGlass = new THREE.Mesh(glassGeo, glassMat);
        cabinGlass.castShadow = true;
        this.carModels.bodyPivot.add(cabinGlass);

        // Teto esportivo na cor da carroceria sobre a cabine
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-0.2, 21.9);
        roofShape.lineTo(-1.2, 23.1);
        roofShape.lineTo(-13.2, 22.9);
        roofShape.lineTo(-14.6, 21.7);
        roofShape.closePath();

        const roofGeo = centerZOnly(new THREE.ExtrudeGeometry(roofShape, {
            steps: 1,
            depth: 19.6,
            bevelEnabled: true,
            bevelThickness: 1.0,
            bevelSize: 0.4,
            bevelSegments: 1
        }));
        const roofMesh = new THREE.Mesh(roofGeo, bodyMat);
        roofMesh.castShadow = true;
        this.carModels.bodyPivot.add(roofMesh);

        // Faixa esportiva central branca no capô e no teto
        const stripeHood = new THREE.Mesh(new THREE.BoxGeometry(17.5, 0.5, 4.8), stripeMat);
        stripeHood.position.set(17.2, 13.4, 0);
        stripeHood.rotation.z = -0.16;
        this.carModels.bodyPivot.add(stripeHood);

        const stripeRoof = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.4, 4.8), stripeMat);
        stripeRoof.position.set(-7.2, 23.35, 0);
        this.carModels.bodyPivot.add(stripeRoof);

        // 3. Saias Laterais de Carbono + Scoop de Admissão no Capô
        const skirtGeo = new THREE.BoxGeometry(34, 2.0, 29.0);
        const skirts = new THREE.Mesh(skirtGeo, accentDarkMat);
        skirts.position.set(0, 5.1, 0);
        skirts.castShadow = true;
        this.carModels.bodyPivot.add(skirts);

        const scoop = new THREE.Mesh(new THREE.BoxGeometry(9.5, 2.0, 8.2), accentDarkMat);
        scoop.position.set(14.5, 14.3, 0);
        scoop.rotation.z = -0.14;
        this.carModels.bodyPivot.add(scoop);

        // Splitter dianteiro + Difusor traseiro aerodinâmico
        const splitter = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.4, 29.0), accentDarkMat);
        splitter.position.set(27.2, 4.8, 0);
        this.carModels.bodyPivot.add(splitter);

        const diffuser = new THREE.Mesh(new THREE.BoxGeometry(4.5, 3.6, 26.5), accentDarkMat);
        diffuser.position.set(-26.8, 6.0, 0);
        this.carModels.bodyPivot.add(diffuser);

        // Ponteiras duplas de escapamento cromadas
        const exhGeo = new THREE.CylinderGeometry(1.2, 1.2, 3.2, 10);
        [-5.5, 5.5].forEach(zPos => {
            const exh = new THREE.Mesh(exhGeo, chromeMat);
            exh.rotation.z = Math.PI / 2;
            exh.position.set(-28.4, 5.8, zPos);
            this.carModels.bodyPivot.add(exh);
        });

        // 4. Aerofólio Traseiro GT (Rear Wing)
        const wingStrutGeo = new THREE.BoxGeometry(3.2, 6.2, 1.2);
        [-8.5, 8.5].forEach(zPos => {
            const strut = new THREE.Mesh(wingStrutGeo, accentDarkMat);
            strut.position.set(-24.2, 17.2, zPos);
            strut.rotation.z = 0.22;
            this.carModels.bodyPivot.add(strut);
        });
        const wingBlade = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.2, 28.4), accentDarkMat);
        wingBlade.position.set(-25.2, 20.4, 0);
        wingBlade.rotation.z = 0.08;
        wingBlade.castShadow = true;
        this.carModels.bodyPivot.add(wingBlade);

        // Endplates laranja nas pontas do aerofólio
        [-14.3, 14.3].forEach(zPos => {
            const ep = new THREE.Mesh(new THREE.BoxGeometry(7.6, 3.6, 0.7), bodyMat);
            ep.position.set(-25.2, 20.4, zPos);
            this.carModels.bodyPivot.add(ep);
        });

        // Retrovisores
        [-14.2, 14.2].forEach(zPos => {
            const mir = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.0, 2.6), bodyMat);
            mir.position.set(5.0, 15.8, zPos);
            this.carModels.bodyPivot.add(mir);
        });

        // 5. Faróis LED Dianteiros + Barra de Lanterna/Freio Traseira Reativa
        const hlMat = new THREE.MeshStandardMaterial({
            color: 0xFFFBEB,
            emissive: 0xFEF08A,
            emissiveIntensity: 1.2
        });
        [-9.2, 9.2].forEach(zPos => {
            const hl = new THREE.Mesh(new THREE.BoxGeometry(1.8, 2.4, 6.2), hlMat);
            hl.position.set(27.6, 9.6, zPos);
            this.carModels.bodyPivot.add(hl);
        });

        this.carModels.brakeLightMat = new THREE.MeshStandardMaterial({
            color: 0xEF4444,
            emissive: 0xDC2626,
            emissiveIntensity: 0.75
        });
        // Lightbar contínua + blocos laterais
        const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 23.5), this.carModels.brakeLightMat);
        lightBar.position.set(-27.4, 12.2, 0);
        this.carModels.bodyPivot.add(lightBar);

        [-9.2, 9.2].forEach(zPos => {
            const tl = new THREE.Mesh(new THREE.BoxGeometry(1.6, 2.8, 5.8), this.carModels.brakeLightMat);
            tl.position.set(-27.5, 11.8, zPos);
            this.carModels.bodyPivot.add(tl);
        });

        // 6. Rodas Esportivas Multi-Raios + Pinças de Freio Vermelhas
        const tireGeo = new THREE.CylinderGeometry(7.6, 7.6, 6.2, 20);
        const tireMat = new THREE.MeshStandardMaterial({
            color: 0x11151C,
            roughness: 0.88,
            metalness: 0.08,
            flatShading: true
        });
        const rimOuterGeo = new THREE.CylinderGeometry(5.1, 5.1, 6.4, 16);
        const spokeGeo = new THREE.BoxGeometry(9.4, 1.1, 6.55);
        const hubGeo = new THREE.CylinderGeometry(1.6, 1.6, 6.7, 10);
        const caliperMat = new THREE.MeshStandardMaterial({ color: 0xEF4444, roughness: 0.35, metalness: 0.4 });

        const wheelPositions = [
            [-16.2, 7.6, 14.6], [16.5, 7.6, 14.6],
            [-16.2, 7.6, -14.6], [16.5, 7.6, -14.6]
        ];

        this.carModels.wheels = [];
        wheelPositions.forEach(pos => {
            // Pinça de freio fixa (não gira com a roda)
            const caliper = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.8, 6.3), caliperMat);
            caliper.position.set(pos[0] - 2.4, pos[1] + 1.2, pos[2]);
            this.carModels.group.add(caliper);

            const wGroup = new THREE.Group();
            const tire = new THREE.Mesh(tireGeo, tireMat);
            tire.rotation.x = Math.PI / 2;
            tire.castShadow = true;
            wGroup.add(tire);

            const rimRing = new THREE.Mesh(rimOuterGeo, accentDarkMat);
            rimRing.rotation.x = Math.PI / 2;
            wGroup.add(rimRing);

            for (let s = 0; s < 3; s++) {
                const spoke = new THREE.Mesh(spokeGeo, chromeMat);
                spoke.rotation.z = (s * Math.PI) / 3;
                wGroup.add(spoke);
            }

            const hub = new THREE.Mesh(hubGeo, bodyMat);
            hub.rotation.x = Math.PI / 2;
            wGroup.add(hub);

            wGroup.position.set(...pos);
            this.carModels.wheels.push(wGroup);
            this.carModels.group.add(wGroup);
        });

        this.carModels.group.position.set(0, 0, 0);
    },

    /**
     * Vetores 3D Didáticos de Força: u(t) (Controle PID) e F_relevo (Perturbação Gravitacional)
     */
    buildForceVectors: function() {
        this.vectorsGroup = new THREE.Group();
        this.vectorsGroup.visible = this.showForceVectors;

        const createArrow = (hexColor) => {
            const grp = new THREE.Group();
            const mat = new THREE.MeshBasicMaterial({
                color: hexColor,
                transparent: true,
                opacity: 0.92
            });
            const shaftGeo = new THREE.CylinderGeometry(0.9, 0.9, 1, 8);
            shaftGeo.translate(0, 0.5, 0);
            shaftGeo.rotateZ(-Math.PI / 2); // Estende ao longo de +X
            const shaft = new THREE.Mesh(shaftGeo, mat);

            const headGeo = new THREE.ConeGeometry(2.6, 6.5, 10);
            headGeo.rotateZ(-Math.PI / 2);
            const head = new THREE.Mesh(headGeo, mat);

            grp.add(shaft, head);
            grp.userData = { shaft, head, mat };
            grp.visible = false;
            return grp;
        };

        this.ctrlArrow = createArrow(0x00F2FE);
        this.ctrlArrow.position.set(0, 31, 0);
        this.vectorsGroup.add(this.ctrlArrow);

        this.distArrow = createArrow(0xEF4444);
        this.distArrow.position.set(0, 38, 0);
        this.vectorsGroup.add(this.distArrow);

        this.carModels.group.add(this.vectorsGroup);
    },

    _updateArrowMesh: function(arrowGrp, value, maxRef, positiveColor, negativeColor) {
        if (!arrowGrp) return;
        const absVal = Math.abs(value);
        if (absVal < 8) {
            arrowGrp.visible = false;
            return;
        }
        arrowGrp.visible = true;
        const dir = value >= 0 ? 1 : -1;
        const norm = Math.min(1, absVal / maxRef);
        const length = 10 + norm * 42;

        const { shaft, head, mat } = arrowGrp.userData;
        mat.color.setHex(dir > 0 ? positiveColor : negativeColor);
        arrowGrp.rotation.y = dir > 0 ? 0 : Math.PI;
        shaft.scale.set(length, 1, 1);
        head.position.set(length + 2.8, 0, 0);
    },

    /**
     * Pool dinâmico de marcas de pneu (skid marks) geradas por aceleração/frenagem real
     */
    initDynamicSkidMarks: function() {
        this.skidPool = [];
        this.skidCursor = 0;
        this.lastSkidX = null;

        const skidGeo = new THREE.PlaneGeometry(7.5, 3.2);
        const skidMat = new THREE.MeshBasicMaterial({
            color: 0x11161D,
            transparent: true,
            opacity: 0.48,
            depthWrite: false
        });

        for (let i = 0; i < this.maxSkidSegments; i++) {
            const mL = new THREE.Mesh(skidGeo, skidMat);
            const mR = new THREE.Mesh(skidGeo, skidMat);
            mL.visible = false;
            mR.visible = false;
            this.scene.add(mL, mR);
            this.skidPool.push({ mL, mR });
        }
    },

    emitSkidMark: function(x, y, angle) {
        if (!this.skidPool.length) return;
        if (this.lastSkidX !== null && Math.abs(x - this.lastSkidX) < 5.2) return;
        this.lastSkidX = x;

        const pair = this.skidPool[this.skidCursor];
        this.skidCursor = (this.skidCursor + 1) % this.maxSkidSegments;

        const rearX = x - 15 * Math.cos(angle);
        const rearY = y - 15 * Math.sin(angle) + 0.22;

        [pair.mL, pair.mR].forEach((mesh, idx) => {
            mesh.position.set(rearX, rearY, idx === 0 ? -14.4 : 14.4);
            mesh.rotation.set(0, 0, angle);
            mesh.rotateX(-Math.PI / 2);
            mesh.visible = true;
        });
    },

    clearDynamicSkidMarks: function() {
        this.lastSkidX = null;
        if (!this.skidPool) return;
        this.skidPool.forEach(pair => {
            pair.mL.visible = false;
            pair.mR.visible = false;
        });
    },

    /**
     * Sistema de partículas de fumaça / poeira low-poly
     */
    initSmokeParticles: function() {
        this.smokePool = [];
        const smokeGeo = new THREE.DodecahedronGeometry(2.4, 0);
        const baseMat = new THREE.MeshStandardMaterial({
            color: 0xF1F5F9,
            roughness: 0.85,
            transparent: true,
            opacity: 0,
            flatShading: true
        });

        for (let i = 0; i < this.maxSmokePuffs; i++) {
            const puff = new THREE.Mesh(smokeGeo, baseMat.clone());
            puff.visible = false;
            this.scene.add(puff);

            this.smokePool.push({
                mesh: puff,
                active: false,
                life: 0,
                maxLife: 0.8,
                vx: 0,
                vy: 0,
                vz: 0,
                scale: 1,
                rotSpeed: new THREE.Vector3()
            });
        }
    },

    emitSmoke: function(carX, carY, carZ, velocity, isHeavySlip = false) {
        const p = this.smokePool.find(item => !item.active);
        if (!p) return;

        const sideOffset = (Math.random() > 0.5 ? 1 : -1) * (11 + Math.random() * 4.5);
        p.mesh.position.set(carX - 20, carY + 3.0 + Math.random() * 2, carZ + sideOffset);

        p.mesh.rotation.set(
            Math.random() * Math.PI,
            Math.random() * Math.PI,
            Math.random() * Math.PI
        );

        p.active = true;
        p.life = 0;
        p.maxLife = isHeavySlip ? (0.85 + Math.random() * 0.35) : (0.55 + Math.random() * 0.28);
        p.scale = isHeavySlip ? (0.85 + Math.random() * 0.45) : (0.55 + Math.random() * 0.35);
        p.mesh.scale.setScalar(p.scale);
        p.mesh.material.opacity = isHeavySlip ? 0.85 : 0.6;
        p.mesh.visible = true;

        p.vx = -velocity * 0.14 + (Math.random() - 0.5) * 6;
        p.vy = 5.5 + Math.random() * 7;
        p.vz = (Math.random() - 0.5) * 6;

        p.rotSpeed.set(
            (Math.random() - 0.5) * 4,
            (Math.random() - 0.5) * 4,
            (Math.random() - 0.5) * 4
        );
    },

    updateSmoke: function(dt) {
        this.smokePool.forEach(p => {
            if (!p.active) return;

            p.life += dt;
            if (p.life >= p.maxLife) {
                p.active = false;
                p.mesh.visible = false;
                return;
            }

            const progress = p.life / p.maxLife;
            p.mesh.position.x += p.vx * dt;
            p.mesh.position.y += p.vy * dt;
            p.mesh.position.z += p.vz * dt;

            p.mesh.rotation.x += p.rotSpeed.x * dt;
            p.mesh.rotation.y += p.rotSpeed.y * dt;
            p.mesh.rotation.z += p.rotSpeed.z * dt;

            const currentScale = p.scale * (1 + progress * 2.5);
            p.mesh.scale.setScalar(currentScale);
            p.mesh.material.opacity = (1 - progress) * 0.78;
        });
    },

    updateTargetLine: function(val) {
        this.currentSetPoint = val;
        const { y, angle } = this.getElevationAndSlope(val);

        if (this.finishPortal) {
            this.finishPortal.position.set(val, y, 0);
            this.finishPortal.rotation.z = angle;
            this._drawPortalBannerText(val, 'SETPOINT ALVO');
        }

        if (this.settlingZoneGroup) {
            const tol = Math.max(val * 0.04, 4);
            this.settlingZoneGroup.position.set(val, y, 0);
            this.settlingZoneGroup.rotation.z = angle;

            const fill = this.settlingZoneGroup.getObjectByName('zoneFill');
            const eMin = this.settlingZoneGroup.getObjectByName('edgeMin');
            const eMax = this.settlingZoneGroup.getObjectByName('edgeMax');
            if (fill) fill.scale.x = tol * 2;
            if (eMin) eMin.position.x = -tol;
            if (eMax) eMax.position.x = tol;
        }
    },

    _updatePortalStatusLEDs: function(position) {
        if (!this.portalLedMeshes.length) return;
        const sp = this.currentSetPoint || 600;
        const tol = Math.max(sp * 0.04, 2);
        const err = sp - position;

        let hex = 0x00F2FE; // Ciano: em trânsito / aproximando
        if (Math.abs(err) <= tol) {
            hex = 0x10B981; // Verde Esmeralda: dentro da faixa de acomodação!
        } else if (position > sp + tol) {
            hex = 0xEF4444; // Vermelho: Overshoot!
        }

        const mat = this.portalLedMeshes[0].material;
        if (mat && mat.color.getHex() !== hex) {
            mat.color.setHex(hex);
            mat.emissive.setHex(hex);
        }
    },

    updateTransform: function(position, velocity, acceleration, dt) {
        if (!this.carModels || !this.carModels.group) return;

        const { y, angle } = this.getElevationAndSlope(position);

        this.carModels.group.position.x = position;
        this.carModels.group.position.y = y;
        this.carModels.group.rotation.z = angle;

        // Dinâmica de suspensão no bodyPivot (empina levemente ao acelerar, mergulha ao frear)
        if (this.carModels.bodyPivot) {
            const squatPitch = THREE.MathUtils.clamp(acceleration * 0.0022, -0.065, 0.065);
            this.carModels.bodyPivot.rotation.z = THREE.MathUtils.lerp(
                this.carModels.bodyPivot.rotation.z,
                -squatPitch,
                0.22
            );
        }

        // Guinada sutil sob forte torque
        const driftYaw = THREE.MathUtils.clamp(-acceleration * 0.00025, -0.045, 0.045);
        this.carModels.group.rotation.y = THREE.MathUtils.lerp(
            this.carModels.group.rotation.y,
            driftYaw,
            0.15
        );

        // Lanternas de freio reativas quando freando / aplicando força reversa
        const force = window.SIM_STATE ? (window.SIM_STATE.lastForce || 0) : 0;
        const disturbance = window.SIM_STATE ? (window.SIM_STATE.disturbance || 0) : 0;
        const isBraking = (force < -25 && velocity > 0.5) || (force > 25 && velocity < -0.5);
        if (this.carModels.brakeLightMat) {
            this.carModels.brakeLightMat.emissiveIntensity = isBraking ? 2.4 : 0.65;
        }

        // Atualiza vetores 3D de força (Controle PID u(t) e Perturbação F_relevo)
        if (this.showForceVectors && this.vectorsGroup) {
            this._updateArrowMesh(this.ctrlArrow, force, 1500, 0x00F2FE, 0xF59E0B);
            this._updateArrowMesh(this.distArrow, disturbance, 250, 0x22C55E, 0xEF4444);
        }

        // Rotação física das rodas
        const wheelRot = (velocity * dt) / 7.6;
        if (this.carModels.wheels) {
            this.carModels.wheels.forEach(w => {
                w.rotation.z -= wheelRot;
            });
        }

        // Marcas de pneu dinâmicas sob forte esforço do atuador ou frenagem intensa
        const heavySlip = Math.abs(force) > 950 || Math.abs(acceleration) > 14;
        if (heavySlip && Math.abs(velocity) > 1.5) {
            this.emitSkidMark(position, y, angle);
        }

        // Emissão de fumaça proporcional ao movimento/esforço
        if (Math.abs(velocity) > 1.2 || Math.abs(acceleration) > 6) {
            this.smokeEmitTimer += dt;
            const interval = heavySlip ? 0.032 : 0.055;
            if (this.smokeEmitTimer > interval) {
                this.smokeEmitTimer = 0;
                this.emitSmoke(position, y, 0, velocity, heavySlip);
            }
        }
        this.updateSmoke(dt);
        this._updatePortalStatusLEDs(position);

        // Acompanhamento dinâmico da sombra solar (mantém sombras 4K nítidas ao longo dos 3200m!)
        if (this.sunLight && this.sunTarget) {
            this.sunTarget.position.set(position + 40, y, 0);
            this.sunLight.position.set(position + 220, y + 460, 260);
        }
        if (this.skyDome) {
            this.skyDome.position.x = position;
        }

        // Câmera suave conforme modo ativo ('iso' | 'chase' | 'side')
        if (this.cameraMode === 'chase') {
            const targetX = position - 115;
            const targetY = y + 52;
            this.perspCamera.position.x = THREE.MathUtils.lerp(this.perspCamera.position.x, targetX, 0.12);
            this.perspCamera.position.y = THREE.MathUtils.lerp(this.perspCamera.position.y, targetY, 0.10);
            this.perspCamera.position.z = THREE.MathUtils.lerp(this.perspCamera.position.z, 0, 0.12);

            const lookAheadY = this.getElevationAndSlope(position + 95).y;
            this.perspCamera.lookAt(position + 95, THREE.MathUtils.lerp(y, lookAheadY, 0.45) + 14, 0);
        } else if (this.cameraMode === 'side') {
            const targetCamX = THREE.MathUtils.clamp(position + 55, 60, this.trackLength - 200);
            this.orthoCamera.position.x = THREE.MathUtils.lerp(this.orthoCamera.position.x, targetCamX, 0.10);
            this.orthoCamera.position.y = THREE.MathUtils.lerp(this.orthoCamera.position.y, y + 48, 0.10);
            this.orthoCamera.position.z = 420;
            this.orthoCamera.lookAt(this.orthoCamera.position.x, y + 20, 0);
        } else {
            const targetCamX = THREE.MathUtils.clamp(position + 45, 60, this.trackLength - 200);
            const targetCamY = y + 275;
            this.orthoCamera.position.x = THREE.MathUtils.lerp(this.orthoCamera.position.x, targetCamX, 0.085);
            this.orthoCamera.position.y = THREE.MathUtils.lerp(this.orthoCamera.position.y, targetCamY, 0.085);
            this.orthoCamera.position.z = 195;
            this.orthoCamera.lookAt(this.orthoCamera.position.x + 20, y + 10, -8);
        }
    },

    reset: function() {
        if (this.carModels && this.carModels.group) {
            const { y, angle } = this.getElevationAndSlope(0);
            this.carModels.group.position.set(0, y, 0);
            this.carModels.group.rotation.set(0, 0, angle);
            if (this.carModels.bodyPivot) {
                this.carModels.bodyPivot.rotation.set(0, 0, 0);
            }
            if (this.carModels.brakeLightMat) {
                this.carModels.brakeLightMat.emissiveIntensity = 0.65;
            }
            if (this.sunLight && this.sunTarget) {
                this.sunTarget.position.set(40, y, 0);
                this.sunLight.position.set(220, y + 460, 260);
            }
            this._syncCameraImmediate(0);
        }

        if (this.ctrlArrow) this.ctrlArrow.visible = false;
        if (this.distArrow) this.distArrow.visible = false;
        this._updatePortalStatusLEDs(0);
        this.clearDynamicSkidMarks();

        if (this.smokePool) {
            this.smokePool.forEach(p => {
                p.active = false;
                if (p.mesh) p.mesh.visible = false;
            });
        }
    },

    _renderLoop: function(now) {
        const dt = Math.min(0.05, Math.max(0.001, ((now || performance.now()) - this._lastFrameTime) / 1000));
        this._lastFrameTime = now || performance.now();
        this._clockTime += dt;

        // Movimento sutil e orgânico das nuvens low-poly
        if (this.cloudsGroup) {
            this.cloudsGroup.children.forEach(cloud => {
                cloud.position.x += cloud.userData.speed * dt;
                if (cloud.position.x > this.trackLength + 300) {
                    cloud.position.x = -500;
                }
            });
        }

        if (this.renderer && this.scene && this.camera) {
            this.renderer.render(this.scene, this.camera);
        }
        this._raf = requestAnimationFrame(this._renderLoop);
    },

    destroy: function() {
        if (this._raf) cancelAnimationFrame(this._raf);
        if (this._ro) this._ro.disconnect();
        if (this._boundResize) window.removeEventListener('resize', this._boundResize);
        if (this._boundWheel && this.renderer && this.renderer.domElement) {
            this.renderer.domElement.removeEventListener('wheel', this._boundWheel);
        }
        if (this.smokePool) {
            this.smokePool.forEach(p => {
                if (p.mesh && p.mesh.geometry) p.mesh.geometry.dispose();
                if (p.mesh && p.mesh.material) p.mesh.material.dispose();
            });
            this.smokePool = [];
        }
        if (this.renderer) {
            this.renderer.dispose();
            if (this.renderer.domElement && this.renderer.domElement.parentNode) {
                this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
            }
        }
        this.scene = null;
        this.renderer = null;
        this.carModels = {};
        this.trackGroup = null;
        this.finishPortal = null;
    }
};
