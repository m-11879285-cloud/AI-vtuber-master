let model = null;
let audioCtx = null;
let currentMode = 'text';
let livePollTimer = null;
let cameraStream = null;

const IS_ANDROID = typeof window.AndroidBridge !== 'undefined';

const canvas = document.getElementById('live2d-canvas');
const placeholder = document.getElementById('live2d-placeholder');
const chatLog = document.getElementById('chat-log');
const chatForm = document.getElementById('chat-form');
const chatMessage = document.getElementById('chat-message');
const btnSend = document.getElementById('btn-send');
const btnReset = document.getElementById('btn-reset');
const statusText = document.getElementById('status-text');
const statusDot = document.querySelector('.status-dot');

const modeTabs = document.querySelectorAll('.mode-tab');
const micPanel = document.getElementById('mic-panel');
const cameraPanel = document.getElementById('camera-panel');
const livePanel = document.getElementById('live-panel');
const btnMic = document.getElementById('btn-mic');
const micHint = document.getElementById('mic-hint');
const cameraPreview = document.getElementById('camera-preview');
const cameraOverlay = document.getElementById('camera-overlay');
const cameraMessage = document.getElementById('camera-message');
const btnCapture = document.getElementById('btn-capture');
const livePlatform = document.getElementById('live-platform');
const liveId = document.getElementById('live-id');
const btnLiveStart = document.getElementById('btn-live-start');
const btnLiveStop = document.getElementById('btn-live-stop');
const liveHint = document.getElementById('live-hint');

function setStatus(text, speaking = false) {
    statusText.textContent = text;
    statusDot.classList.toggle('speaking', speaking);
}

function scrollToBottom() {
    chatLog.scrollTo({ top: chatLog.scrollHeight, behavior: 'smooth' });
}

function addMessage(text, who) {
    const div = document.createElement('div');
    div.className = `message ${who}`;
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    div.appendChild(bubble);
    chatLog.appendChild(div);
    scrollToBottom();
    return bubble;
}

function addTyping() {
    const div = document.createElement('div');
    div.className = 'message arona typing';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = 'Arona sedang berpikir...';
    div.appendChild(bubble);
    chatLog.appendChild(div);
    scrollToBottom();
    return div;
}

function playAudio(url) {
    return new Promise(async (resolve) => {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const ctx = audioCtx;

        try {
            const res = await fetch(url);
            const buf = await res.arrayBuffer();
            const audioBuffer = await ctx.decodeAudioData(buf);

            const source = ctx.createBufferSource();
            source.buffer = audioBuffer;

            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            analyser.connect(ctx.destination);

            const data = new Uint8Array(analyser.frequencyBinCount);
            let lastMouth = 0;

            const tick = () => {
                analyser.getByteFrequencyData(data);
                let sum = 0;
                for (let i = 0; i < data.length; i++) sum += data[i];
                const vol = sum / data.length / 255;
                const target = vol > 0.08 ? Math.min(1, vol * 3) : 0;
                lastMouth = lastMouth * 0.6 + target * 0.4;
                if (model && model.internalModel) {
                    model.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', lastMouth * 1.2);
                }
                requestAnimationFrame(tick);
            };

            await ctx.resume();
            setStatus('sedang bicara...', true);
            source.start(0);
            requestAnimationFrame(tick);

            source.onended = () => {
                setStatus('mendengarkan...', false);
                if (model && model.internalModel) {
                    model.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', 0);
                }
                resolve();
            };
        } catch (e) {
            console.error(e);
            setStatus('mendengarkan...', false);
            resolve();
        } finally {
            setTimeout(() => {
                if (model && model.internalModel) {
                    model.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', 0);
                }
            }, 400);
        }
    });
}

async function sendChat(text, userLabel) {
    const label = userLabel || 'user';
    if (label !== 'system') addMessage(text, 'user');
    const typing = addTyping();
    btnSend.disabled = true;

    try {
        const res = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text }),
        });
        const data = await res.json();
        typing.remove();

        if (!res.ok) {
            addMessage('Error: ' + (data.error || 'gagal'), 'arona');
            return;
        }
        addMessage(data.text, 'arona');
        await playAudio(data.audio);
    } catch (e) {
        typing.remove();
        addMessage('Error: ' + e.message, 'arona');
    } finally {
        btnSend.disabled = false;
        chatMessage.focus();
    }
}

async function sendVision(imageB64, text) {
    const typing = addTyping();
    btnCapture.disabled = true;

    try {
        const res = await fetch('/api/vision', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imageB64, message: text || '' }),
        });
        const data = await res.json();
        typing.remove();

        if (!res.ok) {
            addMessage('Error: ' + (data.error || 'gagal'), 'arona');
            return;
        }
        addMessage(data.text, 'arona');
        await playAudio(data.audio);
    } catch (e) {
        typing.remove();
        addMessage('Error: ' + e.message, 'arona');
    } finally {
        btnCapture.disabled = false;
    }
}

chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (currentMode === 'text' && chatMessage.value.trim()) {
        sendChat(chatMessage.value.trim());
        chatMessage.value = '';
    }
});

btnReset.addEventListener('click', async () => {
    await fetch('/api/reset', { method: 'POST' });
    chatLog.innerHTML = '';
    addMessage('Halo! Aku Arona. Mau ngobrol apa hari ini?', 'arona');
});

// ---------------------------------------------------------------------------
// Mode switching
// ---------------------------------------------------------------------------

modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
        setMode(tab.dataset.mode);
    });
});

function setMode(mode) {
    currentMode = mode;
    modeTabs.forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
    chatForm.classList.toggle('hidden', mode !== 'text');
    micPanel.classList.toggle('hidden', mode !== 'mic');
    cameraPanel.classList.toggle('hidden', mode !== 'camera');
    livePanel.classList.toggle('hidden', mode !== 'live');

    if (mode === 'text') {
        chatMessage.focus();
    } else if (mode === 'mic') {
        setupMic();
    } else if (mode === 'camera') {
        setupCamera();
    } else if (mode === 'live') {
        liveId.focus();
    }
}

// ---------------------------------------------------------------------------
// Mic mode
// ---------------------------------------------------------------------------

let recorder = null;
let isRecording = false;

function setupMic() {
    if (IS_ANDROID) {
        micHint.textContent = 'Tekan tombol, ucapkan sesuatu, lalu tekan lagi untuk kirim';
    } else if (window.SpeechRecognition || window.webkitSpeechRecognition) {
        micHint.textContent = 'Tekan dan tahan untuk bicara, lepas untuk mengirim';
    } else {
        micHint.textContent = 'Browser tidak mendukung pengenalan suara. Gunakan mode Teks atau app Android.';
        btnMic.disabled = true;
    }
}

btnMic.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (IS_ANDROID) {
        if (!isRecording) {
            isRecording = true;
            btnMic.classList.add('recording');
            btnMic.textContent = 'Sedang mendengar...';
            window.AndroidBridge.startMic();
        }
    } else if (window.SpeechRecognition || window.webkitSpeechRecognition) {
        startSpeechRecognition();
    }
});

btnMic.addEventListener('pointerup', (e) => {
    e.preventDefault();
    if (IS_ANDROID) {
        if (isRecording) {
            stopAndroidMic();
        }
    } else if (recorder && recorder.state !== 'idle') {
        stopSpeechRecognition();
    }
});

btnMic.addEventListener('pointerleave', (e) => {
    e.preventDefault();
    if (!IS_ANDROID && recorder && recorder.state !== 'idle') {
        stopSpeechRecognition();
    }
});

function startSpeechRecognition() {
    if (!recorder) {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        recorder = new SR();
        recorder.lang = 'id-ID';
        recorder.continuous = true;
        recorder.interimResults = false;
        recorder.onresult = (event) => {
            let final = '';
            for (let i = 0; i < event.results.length; i++) {
                if (event.results[i].isFinal) final += event.results[i][0].transcript;
            }
            if (final.trim()) {
                addMessage(final.trim(), 'user');
                sendChat(final.trim());
            }
        };
        recorder.onerror = () => stopSpeechRecognition();
    }
    btnMic.classList.add('recording');
    btnMic.textContent = 'Sedang mendengar...';
    setStatus('sedang mendengarkan suaramu...');
    try { recorder.start(); } catch (e) { /* already started */ }
}

function stopSpeechRecognition() {
    if (!recorder || recorder.state === 'idle') return;
    try { recorder.stop(); } catch (e) { /* ignore */ }
    btnMic.classList.remove('recording');
    btnMic.textContent = 'Tahan untuk bicara';
    setStatus('mendengarkan...', false);
}

function stopAndroidMic() {
    isRecording = false;
    btnMic.classList.remove('recording');
    btnMic.textContent = 'Tahan untuk bicara';
    window.AndroidBridge.stopMic();
}

function onAndroidMicResult(text) {
    if (text && text.trim()) {
        addMessage(text.trim(), 'user');
        sendChat(text.trim());
    }
}

// ---------------------------------------------------------------------------
// Camera mode
// ---------------------------------------------------------------------------

async function setupCamera() {
    if (IS_ANDROID) {
        cameraOverlay.textContent = 'Tekan "Arona, lihat aku!" untuk memotret';
        return;
    }
    try {
        cameraStream = await navigator.mediaDevices.getUserMedia({ video: true });
        cameraPreview.srcObject = cameraStream;
        cameraOverlay.style.display = 'none';
        btnCapture.disabled = false;
    } catch (e) {
        cameraOverlay.textContent = 'Kamera tidak tersedia: ' + e.message;
        btnCapture.disabled = true;
    }
}

btnCapture.addEventListener('click', () => {
    const text = cameraMessage.value.trim();
    if (IS_ANDROID) {
        window.AndroidBridge.takePhoto(text);
        return;
    }
    if (!cameraStream) return;
    const track = cameraStream.getVideoTracks()[0];
    const settings = track.getSettings();
    const video = document.createElement('video');
    video.srcObject = cameraStream;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;

    setTimeout(() => {
        const w = settings.width || video.videoWidth;
        const h = settings.height || video.videoHeight;
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        off.getContext('2d').drawImage(video, 0, 0, w, h);
        const b64 = off.toDataURL('image/jpeg', 0.6).split(',')[1];
        sendVision(b64, text);
        cameraMessage.value = '';
    }, 250);
});

function onAndroidPhoto(base64, text) {
    sendVision(base64, text || '');
    cameraMessage.value = '';
}

// ---------------------------------------------------------------------------
// Live mode
// ---------------------------------------------------------------------------

btnLiveStart.addEventListener('click', async () => {
    const platform = livePlatform.value;
    const id = liveId.value.trim();
    if (!id) {
        liveHint.textContent = 'Masukkan video ID YouTube atau nama channel Twitch dulu!';
        return;
    }
    btnLiveStart.disabled = true;
    btnLiveStop.disabled = false;
    liveHint.textContent = 'Menghubungkan...';

    try {
        const res = await fetch('/api/live/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, id }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'gagal');
        liveHint.textContent = 'Live dimulai! Arona membaca chat ' + platform.toUpperCase();
        livePollTimer = setInterval(pollLive, 1500);
    } catch (e) {
        btnLiveStart.disabled = false;
        btnLiveStop.disabled = true;
        liveHint.textContent = 'Gagal: ' + e.message;
    }
});

btnLiveStop.addEventListener('click', async () => {
    clearInterval(livePollTimer);
    livePollTimer = null;
    btnLiveStart.disabled = false;
    btnLiveStop.disabled = true;
    liveHint.textContent = 'Live dihentikan';
    await fetch('/api/live/stop', { method: 'POST' });
});

async function pollLive() {
    try {
        const res = await fetch('/api/live/poll');
        const data = await res.json();
        if (!data.running) {
            clearInterval(livePollTimer);
            livePollTimer = null;
            btnLiveStart.disabled = false;
            btnLiveStop.disabled = true;
            liveHint.textContent = 'Live berakhir';
            return;
        }
        for (const msg of data.messages) {
            if (msg.type === 'chat') {
                addMessage(msg.author + ': ' + msg.text, 'user');
            } else if (msg.type === 'reply') {
                addMessage(msg.text, 'arona');
                if (msg.audio) playAudio(msg.audio);
            }
        }
    } catch (e) {
        console.error('live poll error:', e);
    }
}

// ---------------------------------------------------------------------------
// Live2D
// ---------------------------------------------------------------------------

async function initLive2D() {
    try {
        const res = await fetch('/live2d/model.model3.json');
        if (!res.ok) throw new Error('no model');
        placeholder.style.display = 'none';

        const app = new PIXI.Application({
            view: canvas,
            autoStart: true,
            resizeTo: canvas.parentElement,
            backgroundAlpha: 0,
        });
        window.__pixiApp = app;

        model = await PIXI.live2d.Live2DModel.from('live2d/model.model3.json', { autoInteract: false });
        console.log('Live2D loaded. size:', model.width, 'x', model.height);
        model.anchor.set(0.5, 0.55);
        app.stage.addChild(model);

        function fitModel() {
            const scale = Math.min(app.screen.width / model.width, app.screen.height / model.height) * 1.4;
            model.scale.set(scale);
            model.x = app.screen.width / 2;
            model.y = app.screen.height * 0.98;
        }
        fitModel();
        app.renderer.on('resize', fitModel);

        model.on('hit', (hitAreas) => {
            if (hitAreas.includes('Body')) model.motion('tap_body');
        });
    } catch (e) {
        console.log('Live2D not loaded:', e.message);
    }
}

initLive2D();
setStatus('mendengarkan...');
chatMessage.focus();
