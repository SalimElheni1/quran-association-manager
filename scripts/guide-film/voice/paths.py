"""Where the film's files go: the same folder as paths.js."""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.abspath(os.environ.get('QBM_FILM_DIR') or os.path.join(HERE, '..', '..', '..', 'guide-output', 'film'))
VOICE = os.path.join(WORK, 'voice')
MODELS = os.path.join(VOICE, 'models')
TAKES = os.path.join(VOICE, 'takes')
LINES = os.path.join(VOICE, 'lines.json')
