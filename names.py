"""Model names. Map a logged id to one display name, only where the base model is certain."""
import re

EXACT = {
    'kimi-k3.1-pro': 'Kimi K3.1 Pro', 'moonshotai/kimi-k3.1-pro': 'Kimi K3.1 Pro', 'minimax-m4': 'MiniMax M4',
    'deepseek-flash': 'DeepSeek Flash', 'deepseek-v4-pro': 'DeepSeek V4 Pro',
    'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash', 'deepseek-v4.1-flash-1017': 'DeepSeek V4.1 Flash 1017',
    'deepseek-v4.1-flash-1214': 'DeepSeek V4.1 Flash 1214',
    'deepseek-v4.1-flash-1017-ultrafast': 'DeepSeek V4.1 Flash 1017 Ultrafast',
    'deepseek-v4.1-flash-free': 'DeepSeek V4.1 Flash Free', 'mimo-v2.6-flash-free': 'MiMo V2.6 Flash Free',
    'sage-s2.1-flash': 'Sage S2.1 Flash', 'atria-dawn': 'Atria Dawn', 'codex-auto-review': 'Codex Auto Review',
    'gemini-4-carbon': 'Gemini 4 Carbon', 'gemini-4-argon': 'Gemini 4 Argon', 'gemini-4-neon': 'Gemini 4 Neon',
    'gemini-4-hydrogen': 'Gemini 4 Hydrogen', 'gemini-4-hydrogen-tiered-high': 'Gemini 4 Hydrogen Tiered High',
    'gemini-3.8-flash': 'Gemini 3.8 Flash', 'gemini-3.8-flash-control': 'Gemini 3.8 Flash Control',
    'qwen3.8-flash-next-iq2_xs': 'Qwen 3.8 Flash Next IQ2 XS', 'z-ai/glm-5.3-flash': 'GLM 5.3 Flash',
    'minimaxai/minimax-m3.1-flash': 'MiniMax M3.1 Flash',
    'nvidia/nemotron-3.5-super-vl-120b-a12b': 'Nemotron 3.5 Super VL',
    'nvidia/nemotron-3.5-lightning-30b-a3b': 'Nemotron 3.5 Lightning',
}
CLAUDE = re.compile(r'claude-(opus|fable|sonnet|haiku)-(\d{1,2})(?:[-.](\d{1,2}))?(?:-20\d{6})?')
GPT = re.compile(r'gpt-(\d+(?:\.\d+)?)-(sol|astra|luna|terra)')
# Reasoning effort is a request setting. It changes how many tokens are used, not the unit price.
EFFORT = re.compile(r'(.+)-(?:minimal|low|medium|high|xhigh|max)')


def known(name):
    key = name.lower()
    if key in EXACT:
        return EXACT[key]
    match = CLAUDE.fullmatch(key)
    if match:
        family, major, minor = match.groups()
        return f"Claude {family.title()} {major}" + (f".{minor}" if minor else '')
    match = GPT.fullmatch(key)
    if match:
        return f"GPT-{match[1]} {match[2].title()}"
    return None


def display(name):
    """Return a display name. Unknown ids stay exactly as logged."""
    if not isinstance(name, str) or not name.strip():
        return None
    name = name.strip()
    direct = known(name)
    if direct:
        return direct
    match = EFFORT.fullmatch(name.lower())
    return (known(match[1]) if match else None) or name
