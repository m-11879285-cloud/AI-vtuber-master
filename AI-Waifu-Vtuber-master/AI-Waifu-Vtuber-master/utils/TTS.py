import os
import requests
import urllib.parse
from config import *

# https://github.com/snakers4/silero-models#text-to-speech
def silero_tts(tts, language, model, speaker):
    import torch
    device = torch.device('cpu')
    torch.set_num_threads(4)
    local_file = 'model.pt'

    if not os.path.isfile(local_file):
        torch.hub.download_url_to_file(f'https://models.silero.ai/models/tts/{language}/{model}.pt',
                                    local_file)  

    model = torch.package.PackageImporter(local_file).load_pickle("tts_models", "model")
    model.to(device)

    example_text = "i'm fine thank you and you?"
    sample_rate = 48000

    audio_paths = model.save_wav(text=tts,
                                speaker=speaker,
                                sample_rate=sample_rate)
    
# https://fish.audio -- speak with a trained (cloned) voice from your account
def fish_tts(tts):
    result = requests.post(
        'https://api.fish.audio/v1/tts',
        headers={
            'Authorization': f'Bearer {fish_api_key}',
            'Content-Type': 'application/json',
            'model': 's2.1-pro-free',
        },
        json={
            'text': tts,
            'reference_id': fish_reference_id,
            'format': 'mp3',
            'mp3_bitrate': 192,
            'temperature': 0.5,
            'top_p': 0.5,
            'repetition_penalty': 1.5,
            'condition_on_previous_chunks': False,
        },
    )
    with open("test.mp3", "wb") as outfile:
        outfile.write(result.content)

def voicevox_tts(tts):
    # You need to run VoicevoxEngine.exe first before running this script
    from utils.katakana import katakana_converter
    
    voicevox_url = 'http://localhost:50021'
    # Convert the text to katakana. Example: ORANGE -> オレンジ, so the voice will sound more natural
    katakana_text = katakana_converter(tts)
    # You can change the voice to your liking. You can find the list of voices on speaker.json
    # or check the website https://voicevox.hiroshiba.jp
    params_encoded = urllib.parse.urlencode({'text': katakana_text, 'speaker': 46})
    request = requests.post(f'{voicevox_url}/audio_query?{params_encoded}')
    params_encoded = urllib.parse.urlencode({'speaker': 46, 'enable_interrogative_upspeak': True})
    request = requests.post(f'{voicevox_url}/synthesis?{params_encoded}', json=request.json())

    with open("test.wav", "wb") as outfile:
        outfile.write(request.content)

if __name__ == "__main__":
    silero_tts()
