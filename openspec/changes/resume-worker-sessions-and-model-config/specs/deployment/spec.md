# deployment Delta

## ADDED Requirements

### Requirement: Model geometry is environment-configurable
The agent SHALL accept optional environment variables `MODEL_CONTEXT_WINDOW` and `MODEL_MAX_TOKENS` that set the context window and maximum output tokens registered with the Pi SDK for the models it serves through the proxy. When unset, the agent SHALL fall back to the built-in defaults (context window 128000, max output tokens 8192), preserving current behavior. Both values SHALL apply to the main model and the manager model.

#### Scenario: Defaults without env vars
- **GIVEN** `MODEL_CONTEXT_WINDOW` and `MODEL_MAX_TOKENS` are not set
- **WHEN** the agent registers its models with the SDK
- **THEN** the models carry the built-in defaults (context window 128000, max output tokens 8192)

#### Scenario: Overrides via env vars
- **GIVEN** `MODEL_CONTEXT_WINDOW=32768` and `MODEL_MAX_TOKENS=4096` are set
- **WHEN** the agent registers its models with the SDK
- **THEN** every registered model carries context window 32768 and max output tokens 4096

#### Scenario: Malformed values fall back to defaults
- **GIVEN** `MODEL_CONTEXT_WINDOW` is set to a non-positive or non-numeric value
- **WHEN** the agent starts
- **THEN** the built-in default for the context window applies and the agent logs that the value was ignored
