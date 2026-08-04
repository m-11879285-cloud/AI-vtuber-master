import os
import re
import uuid
import json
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

conversation = []
lock = threading.Lock()
current_audio = None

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
    global conversation, current_audio
    data = request.get_json(force=True)
    message = (data.get('message') or '').strip()
    if not message:
        return jsonify({'error': 'empty message'}), 400

    with lock:
        conversation.append({'role': 'user', 'content': f'{owner_name} said {message}'})
        try:
            response = openai.ChatCompletion.create(
                model=llm_model,
                messages=get_prompt(),
                max_tokens=256,
                temperature=0.8,
                top_p=0.9,
            )
        except Exception as e:
            conversation.pop()
            return jsonify({'error': str(e)}), 500

        try:
            reply = response['choices'][0]['message']['content']
        except (KeyError, IndexError, TypeError):
            conversation.pop()
            return jsonify({'error': 'Model tidak menjawab (coba lagi). Terima: %s' % str(response)[:200]}), 502

        conversation.append({'role': 'assistant', 'content': reply})

        while sum(len(d['content']) for d in conversation) > 4000:
            conversation.pop(2)

        cleaned = clean_text(reply)
        ja = translate_google(cleaned, detect_google(cleaned), 'JA')
        fish_tts(ja)

        audio_name = f'{uuid.uuid4().hex}.mp3'
        os.replace(os.path.join(BASE_DIR, 'test.mp3'), os.path.join(AUDIO_DIR, audio_name))
        current_audio = audio_name

    return jsonify({'text': reply, 'audio': f'/audio/{audio_name}'})


@app.errorhandler(Exception)
def handle_error(e):
    with open(os.path.join(BASE_DIR, 'server_error.log'), 'a', encoding='utf-8') as f:
        f.write(traceback.format_exc() + '\n')
    return jsonify({'error': str(e)}), 500


@app.route('/api/reset', methods=['POST'])
def reset():
    global conversation
    with lock:
        conversation = []
    return jsonify({'ok': True})


if __name__ == '__main__':
    print('Arona Web UI: http://127.0.0.1:5000')
    app.run(host='0.0.0.0', port=5000, threaded=True)
