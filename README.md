# Vapi -> Inworld voice bridge

Lets a Vapi assistant speak in my own cloned Inworld voice. Vapi's built-in Inworld option only offers
stock voices, so Vapi calls this endpoint ("custom-voice"), which streams the text to Inworld TTS with my
cloned voice ID and streams raw PCM back.

Deploy on Vercel (Edge function). Environment variables:
- INWORLD_API_KEY   Inworld API key (Base64 value from the Inworld portal)
- INWORLD_VOICE_ID  e.g. nifty-tomato-3816__varun_voice
- INWORLD_MODEL     inworld-tts-2 (professional clones need TTS-2)
- VAPI_SECRET       random string, also set as the secret on the Vapi custom voice
- SPEAKING_RATE     optional, 0.5-1.5

Endpoint: https://<project>.vercel.app/api/tts
