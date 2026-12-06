import os

# Tests never call the Claude API: the agent step falls back to the rule-based pick.
# tests/test_loop_agent.py tests the agent's tools and decision handling directly.
os.environ["SONOSCOPE_AI"] = "off"
