import os
import re
import uuid
import json
import base64
import traceback
import threading
import openai
from flask import Flask, request, jsonify, send_from_directory

from config import *
from utils.translate import detect_google, translate_google
from utils.TTS import fish_tts

app = Flask(__name__, static_folder='static')

openai.api_key = api_key
openai.api_base = llm_api_base

owner_name = 'haruki'
blacklist = ["Nightbot", "streamelements"]

conversation = []
conversation_lock = threading.Lock()
tts_lock = threading.Lock()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
AUDIO_DIR = os.path.join(BASE_DIR, 'static', 'audio')
os.makedirs(AUDIO_DIR, exist_ok=True)


def clean_text(text):
    from emoji import demojize
    text = demojize(text)
    text = re.sub(r'[#*`_~\[\]()><|]', '', text)
    text = re.sub(r':[a-z_+-]+:', '', text)
    return re.sub(r'\s+', ' ', text).strip()


def get_prompt():
    prompt = [{'role': 'user', 'content': open('characterConfig/Arona/identity.txt', encoding='utf-8').read()}]
    prompt.append({'role': 'system', 'content': 'Below is conversation history.\n'})
    prompt.extend(conversation[:-1])
    prompt.append({'role': 'system', 'content': 'Here is the latest conversation.\n*Make sure your response is within 100 characters, casual and in-character!\n'})
    prompt.append(conversation[-1])
    return prompt


def ask_llm(messages):
    response = openai.ChatCompletion.create(
        model=llm_model,
        messages=messages,
        max_tokens=256,
        temperature=0.8,
        top_p=0.9,
    )
    reply = response['choices'][0]['message']['content']
    if not reply or not reply.strip():
        raise ValueError('Model tidak menjawab.')
    return reply.strip()


def make_audio(text):
    cleaned = clean_text(text)
    try:
        ja = translate_google(cleaned, detect_google(cleaned), 'JA')
    except Exception:
        ja = cleaned
    with tts_lock:
        fish_tts(ja)
        audio_name = f'{uuid.uuid4().hex}.mp3'
        os.replace(os.path.join(BASE_DIR, 'test.mp3'), os.path.join(AUDIO_DIR, audio_name))
    return f'/audio/{audio_name}'


def generate_reply(message):
    global conversation
    with conversation_lock:
        conversation.append({'role': 'user', 'content': message})
        try:
            reply = ask_llm(get_prompt())
        except Exception:
            conversation.pop()
            raise
        conversation.append({'role': 'assistant', 'content': reply})
        while sum(len(d['content']) for d in conversation) > 4000:
            conversation.pop(2)
    audio = make_audio(reply)
    return reply, audio


@app.route('/')
def index():
    return send_from_directory('static', 'index.html')


@app.route('/live2d/<path:filename>')
def live2d_files(filename):
    return send_from_directory('static/live2d', filename)


@app.route('/audio/<path:filename>')
def audio(filename):
    return send_from_directory(AUDIO_DIR, filename)


@app.route('/api/chat', methods=['POST'])
def chat():
    data = request.get_json(force=True)
    message = (data.get('message') or '').strip()
    if not message:
        return jsonify({'error': 'empty message'}), 400
    try:
        reply, audio = generate_reply(f'{owner_name} said {message}')
    except Exception as e:
        return jsonify({'error': str(e)}), 500
    return jsonify({'text': reply, 'audio': audio})


@app.route('/api/vision', methods=['POST'])
def vision():
    data = request.get_json(force=True)
    image_b64 = data.get('image') or ''
    message = (data.get('message') or '').strip()
    if not image_b64:
        return jsonify({'error': 'no image'}), 400

    identity = open('characterConfig/Arona/identity.txt', encoding='utf-8').read()
    vision_prompt = (
        identity + '\n\n'
        'The user is showing you their face through the camera. '
        'Look at the photo and describe the user\'s facial expression and mood in ONE short sentence '
        'and act as the character above. '
        'Make sure your response is within 100 characters, casual and in-character!\n'
    )
    if message:
        vision_prompt += f'The user also said: {message}\n'
    vision_prompt += 'Respond to the user based on their expression and mood.'

    content = [
        {'type': 'text', 'text': vision_prompt},
        {'type': 'image_url', 'image_url': {'url': f'data:image/jpeg;base64,{image_b64}'}},
    ]
    try:
        response = openai.ChatCompletion.create(
            model=llm_vision_model,
            messages=[{'role': 'user', 'content': content}],
            max_tokens=256,
            temperature=0.8,
            top_p=0.9,
        )
        reply = response['choices'][0]['message']['content'].strip()
    except Exception as e:
        return jsonify({'error': str(e)}), 500

    with conversation_lock:
        conversation.append({'role': 'user', 'content': f'{owner_name} showed their face on camera (expression: looking at camera). {message}'})
        conversation.append({'role': 'assistant', 'content': reply})
        while sum(len(d['content']) for d in conversation) > 4000:
            conversation.pop(2)

    audio = make_audio(reply)
    return jsonify({'text': reply, 'audio': audio})


# ---------------------------------------------------------------------------
# Live chat mode (YouTube + Twitch)
# ---------------------------------------------------------------------------

live_state = {
    'running': False,
    'thread': None,
    'stop_event': threading.Event(),
    'messages': [],  # list of {'type': 'chat'|'reply', 'author', 'text', 'audio'|None}
    'messages_lock': threading.Lock(),
    'last_processed': '',
}


def live_push(**kwargs):
    with live_state['messages_lock']:
        live_state['messages'].append(kwargs)


def live_worker(source):
    try:
        if source['platform'] == 'youtube':
            import pytchat
            live = pytchat.create(video_id=source['id'])
            while live.is_alive() and not live_state['stop_event'].is_set():
                try:
                    for c in live.get().sync_items():
                        if live_state['stop_event'].is_set():
                            return
                        if c.author.name in blacklist:
                            continue
                        if not c.message.startswith('!'):
                            chat_raw = re.sub(r':[^\s]+:', '', c.message).replace('#', '').strip()
                            if chat_raw:
                                live_handle_chat(f'{c.author.name} berkata {chat_raw}', c.author.name)
                    live_state['stop_event'].wait(1)
                except Exception as e:
                    print('YT livechat error:', e)
                    live_state['stop_event'].wait(2)
        elif source['platform'] == 'twitch':
            import socket
            from emoji import demojize
            from utils.twitch_config import server, port, nickname, token
            sock = socket.socket()
            sock.connect((server, port))
            sock.send(f"PASS {token}\n".encode('utf-8'))
            sock.send(f"NICK {nickname}\n".encode('utf-8'))
            sock.send(f"JOIN {source['channel']}\n".encode('utf-8'))
            regex = r":(\w+)!\w+@\w+\.tmi\.twitch\.tv PRIVMSG #\w+ :(.+)"
            sock.settimeout(5)
            while not live_state['stop_event'].is_set():
                try:
                    resp = sock.recv(2048).decode('utf-8')
                    if resp.startswith('PING'):
                        sock.send("PONG\n".encode('utf-8'))
                    else:
                        resp = demojize(resp)
                        m = re.match(regex, resp)
                        if m:
                            username, message = m.group(1), m.group(2)
                            if username in blacklist:
                                continue
                            if message and not message.startswith('!'):
                                live_handle_chat(f'{username} said {message}', username)
                except socket.timeout:
                    continue
                except Exception as e:
                    print('Twitch livechat error:', e)
                    live_state['stop_event'].wait(2)
    except Exception as e:
        print('Live worker error:', e)
    finally:
        live_state['running'] = False


def live_handle_chat(chat_text, author):
    live_push(type='chat', author=author, text=chat_text, audio=None)
    if chat_text == live_state['last_processed']:
        return
    live_state['last_processed'] = chat_text
    try:
        reply, audio = generate_reply(chat_text)
        live_push(type='reply', author='Arona', text=reply, audio=audio)
    except Exception as e:
        print('Live reply error:', e)


@app.route('/api/live/start', methods=['POST'])
def live_start():
    if live_state['running']:
        return jsonify({'error': 'live sudah berjalan'}), 400
    data = request.get_json(force=True)
    platform = data.get('platform')
    if platform not in ('youtube', 'twitch'):
        return jsonify({'error': 'platform harus youtube/twitch'}), 400
    source = {'platform': platform}
    if platform == 'youtube':
        source['id'] = (data.get('id') or '').strip()
        if not source['id']:
            return jsonify({'error': 'butuh video ID YouTube'}), 400
    else:
        source['channel'] = (data.get('channel') or '').strip()
        if not source['channel'].startswith('#'):
            source['channel'] = '#' + source['channel']
        if not source['channel']:
            return jsonify({'error': 'butuh nama channel Twitch'}), 400

    live_state['stop_event'] = threading.Event()
    live_state['running'] = True
    live_state['last_processed'] = ''
    live_state['thread'] = threading.Thread(target=live_worker, args=(source,), daemon=True)
    live_state['thread'].start()
    return jsonify({'ok': True, 'platform': platform})


@app.route('/api/live/stop', methods=['POST'])
def live_stop():
    live_state['stop_event'].set()
    live_state['running'] = False
    return jsonify({'ok': True})


@app.route('/api/live/poll', methods=['GET'])
def live_poll():
    with live_state['messages_lock']:
        msgs = list(live_state['messages'])
        live_state['messages'] = []
    return jsonify({'running': live_state['running'], 'messages': msgs})


@app.errorhandler(Exception)
def handle_error(e):
    with open(os.path.join(BASE_DIR, 'server_error.log'), 'a', encoding='utf-8') as f:
        f.write(traceback.format_exc() + '\n')
    return jsonify({'error': str(e)}), 500


@app.route('/api/reset', methods=['POST'])
def reset():
    global conversation
    with conversation_lock:
        conversation = []
    return jsonify({'ok': True})


if __name__ == '__main__':
    print('Arona Web UI: http://127.0.0.1:5000')
    app.run(host='0.0.0.0', port=5000, threaded=True)
