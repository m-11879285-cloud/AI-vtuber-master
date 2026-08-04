let model = null;
let audioCtx = null;

const canvas = document.getElementById('live2d-canvas');
const placeholder = document.getElementById('live2d-placeholder');
const chatLog = document.getElementById('chat-log');
const chatForm = document.getElementById('chat-form');
const chatMessage = document.getElementById('chat-message');
const btnSend = document.getElementById('btn-send');
const btnReset = document.getElementById('btn-reset');
const statusText = document.getElementById('status-text');
const statusDot = document.querySelector('.status-dot');

function setStatus(text, speaking = false) {
    statusText.textContent = text;
    statusDot.classList.toggle('speaking', speaking);
}

function addMessage(text, who) {
    const div = document.createElement('div');
    div.className = `message ${who}`;
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;
    div.appendChild(bubble);
    chatLog.appendChild(div);
    chatLog.scrollTop = chatLog.scrollHeight;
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
    chatLog.scrollTop = chatLog.scrollHeight;
    return div;
}

function playAudio(url) {
    return new Promise((resolve) => {
        const audio = new Audio(url);
        const ctx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        audioCtx = ctx;

        const src = ctx.createMediaElementSource(audio);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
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
            if (!audio.paused && !audio.ended) requestAnimationFrame(tick);
        };

        audio.onplay = () => {
            setStatus('sedang bicara...', true);
            ctx.resume();
            requestAnimationFrame(tick);
        };
        audio.onended = () => {
            setStatus('mendengarkan...', false);
            if (model && model.internalModel) {
                model.internalModel.coreModel.setParameterValueById('ParamMouthOpenY', 0);
            }
            resolve();
        };
        audio.onerror = () => { setStatus('mendengarkan...', false); resolve(); };
        audio.play().catch(() => {
            setStatus('mendengarkan...', false);
            resolve();
        });
    });
}

async function sendMessage() {
    const text = chatMessage.value.trim();
    if (!text) return;

    chatMessage.value = '';
    addMessage(text, 'user');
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

chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage();
});

btnReset.addEventListener('click', async () => {
    await fetch('/api/reset', { method: 'POST' });
    chatLog.innerHTML = '';
    addMessage('Halo! Aku Arona. Mau ngobrol apa hari ini?', 'arona');
});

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

        await PIXI.live2d.Live2DModel.from('live2d/model.model3.json', { autoInteract: false });
        model = await PIXI.live2d.Live2DModel.from('live2d/model.model3.json', { autoInteract: false });
        model.anchor.set(0.5, 0.55);
        app.stage.addChild(model);

        const scale = Math.min(app.screen.width / model.width, app.screen.height / model.height);
        model.scale.set(scale);
        model.x = app.screen.width / 2;
        model.y = app.screen.height * 0.95;

        model.on('hit', (hitAreas) => {
            if (hitAreas.includes('Body')) model.motion('tap_body');
        });

        app.ticker.add(() => {
            if (model && model.internalModel) model.update(app.ticker.deltaMS);
        });
    } catch (e) {
        console.log('Live2D not loaded:', e.message);
    }
}

initLive2D();
setStatus('mendengarkan...');
chatMessage.focus();
