"""The narrator: voice M2 of Supertonic 3 (code MIT; model OpenRAIL-M, so the film says that a machine speaks)."""
import os
import numpy as np
from paths import MODELS


class Narrator:
    def __init__(self, threads=1):
        from supertonic import TTS
        self.tts = TTS(model_dir=os.path.join(MODELS, 'supertonic'), auto_download=False, intra_op_num_threads=threads)
        self.sr = self.tts.sample_rate
        self.style = self.tts.get_voice_style(voice_name='M2')

    def say(self, text, seed):
        np.random.seed(seed)
        # The vowel marks make this voice slower: 1.35 gives back its own pace. Titles of a few
        # words need more calm to be understood.
        x, _ = self.tts.synthesize(text=text, voice_style=self.style, lang='ar', total_steps=12,
                                   speed=1.35 if len(text) > 70 else 1.12, max_chunk_length=400)
        return np.asarray(x).squeeze()
