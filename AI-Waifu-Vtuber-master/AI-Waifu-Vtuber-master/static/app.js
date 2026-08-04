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
