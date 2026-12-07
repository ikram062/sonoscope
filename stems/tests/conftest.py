import os

# Tests never call an AI API: the agent step falls back to the rule-based pick.
# tests/test_loop_agent.py tests the agent's tools, provider choice and both API loops
# with fake clients.
os.environ["SONOSCOPE_AI"] = "off"
# A developer's real keys or provider choice must not change which path the tests take.
for name in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "SONOSCOPE_AI_PROVIDER"):
    os.environ.pop(name, None)
