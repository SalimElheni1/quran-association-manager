"""The Arabic side of the voice: how a text is read before a stop, and plain letters to compare."""
import re

FATHATAN, DAMMATAN, KASRATAN, FATHA, DAMMA, KASRA, SHADDA, SUKUN = (chr(c) for c in range(0x64B, 0x653))
VOWELS = FATHATAN + DAMMATAN + KASRATAN + FATHA + DAMMA + KASRA
MARKS = VOWELS + SHADDA + SUKUN + '\u0670'
STOPS = '.،:؛؟!'


def order_marks(text, shadda_first=True):
    """One order for a shadda and its vowel (both are typed in either order)."""
    v = f'[{VOWELS}]'
    if shadda_first:
        return re.sub(f'({v}){SHADDA}', lambda m: SHADDA + m.group(1), text)
    return re.sub(f'{SHADDA}({v})', lambda m: m.group(1) + SHADDA, text)


def pause(word):
    """A word as it is read before a stop: no case ending. The -an of adverbs stays (awwalan, tilqa'iyyan),
    as in every news bulletin; spelled as it sounds, because with its alif the narrator said -anaa."""
    word = order_marks(word)
    if word.endswith((FATHATAN + 'ا', 'ا' + FATHATAN)):
        return word[:-2] + FATHA + 'ن' + SUKUN
    if word.endswith(('أ' + FATHATAN, 'ء' + FATHATAN)):  # khata'an is written without an alif
        return word[:-1] + FATHA + 'ن' + SUKUN
    if re.search(f'ة[{MARKS}]*$', word):
        return re.sub(f'ة[{MARKS}]*$', 'ة', word)
    if word and word[-1] in VOWELS:
        body = word[:-1]
        if body.endswith(KASRA + 'ي' + SHADDA):  # al-yawmiyy is read al-yawmii
            return body[:-1]
        if body.endswith((SHADDA, KASRA + 'ي', DAMMA + 'و')):  # a doubled letter, or a long vowel
            return body
        return body + SUKUN
    return word


# This narrator says a few words better with fewer marks: with all of them, "al-madakhil" lost its long i.
EASIER = {
    'الْمَدَاخِيل': 'المداخيل',
    'مَدَاخِيل': 'مداخيل',
    'الدُّفْعَة': 'الدفعة',
    'دُفْعَة': 'دفعة',
    'الْحِصَّة': 'الحصّة',
    'وَوَقْتَهَا': 'ووَقتَها',
    'مَبَالِغ': 'مبالغ',
    'مُشْرِفُ': 'مُشرفُ',
    'حَدِّدْ': 'حدِّد',
    'رَقْمَ': 'رقمَ',
    'الْفِئَة': 'الفِئة',
    'بِصِيغَت': 'بصيغت',
    'بِصِيغَة': 'بصيغة',
}


def spoken(say):
    """The narration as it is read aloud: no quotes, pausal forms before every stop."""
    text = say.replace('«', '').replace('»', '')
    for written, easier in EASIER.items():
        text = text.replace(written, easier)
    text = re.sub(r'\s+', ' ', text).strip()
    parts = re.split(f'([{re.escape(STOPS)}])', text)
    out = ''
    for i in range(0, len(parts), 2):
        phrase = parts[i].strip()
        if phrase:
            words = phrase.split(' ')
            words[-1] = pause(words[-1])
            # After a stop the joining alif is sounded: iftah, idghat (uktub is written with its vowel).
            words[0] = re.sub(f'^ا(?=[^{MARKS}ل]{SUKUN})', 'ا' + KASRA, words[0])
            out += (' ' if out else '') + order_marks(' '.join(words))
        if i + 1 < len(parts):
            out += parts[i + 1]
    return out


ALIKE = str.maketrans({'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه', 'ؤ': 'و', 'ئ': 'ي', 'ک': 'ك', 'ی': 'ي', 'ـ': None, 'ء': None})
DIGITS = str.maketrans('٠١٢٣٤٥٦٧٨٩', '0123456789')


def plain(text):
    """Letters only, spelling variants joined, to compare what was heard with what was written."""
    text = re.sub(f'[{MARKS}]', '', text).translate(ALIKE).translate(DIGITS).lower()
    text = re.sub(r'[^\w\s]', ' ', text)
    return re.sub(r'\s+', ' ', text).strip()


def letters(text):
    """The letters alone, one after the other."""
    return plain(text.replace('«', '').replace('»', '')).replace(' ', '')
