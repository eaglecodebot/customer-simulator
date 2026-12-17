from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4500)]
Identity = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_.:-]{1,160}$")]
AppID = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(Strict):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=512)


class Pair(Strict):
    code: str = Field(min_length=24, max_length=160)
    installation_id: Identity
    label: Short = "Chrome"


class ProviderConfig(Strict):
    provider_name: Short
    provider_type: Literal["gemini", "groq", "compatible"]
    api_key: str | None = Field(default=None, min_length=4, max_length=2048, repr=False)
    base_url: str = Field(default="", max_length=300)
    model_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._@:/-]{0,149}$")]
    quota_group: Short
    priority: int = Field(10, ge=1, le=9999)
    enabled: bool = True
    rpm_limit: int = Field(30, ge=0, le=100000)
    tpm_limit: int = Field(30000, ge=0, le=100000000)
    rpd_limit: int = Field(500, ge=0, le=1000000)
    daily_budget: float = Field(0, ge=0, le=100000)
    price_input_per_million: float = Field(0, ge=0, le=10000)
    price_output_per_million: float = Field(0, ge=0, le=10000)
    max_concurrency: int = Field(2, ge=1, le=16)
    timeout: float = Field(12, ge=2, le=40)
    retries: int = Field(1, ge=0, le=2)

    @model_validator(mode="after")
    def validate_provider(self):
        if any(part in {"", ".", ".."} for part in self.model_id.split("/")):
            raise ValueError("Invalid model ID")
        if self.provider_type == "gemini" and "/" in self.model_id:
            raise ValueError("Enter the bare Gemini model ID")
        if self.daily_budget and not (self.price_input_per_million or self.price_output_per_million):
            raise ValueError("Set token prices to use a daily cost budget")
        return self


class ModelConfig(Strict):
    provider_id: AppID
    model_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9._@:/-]{0,149}$")]
    temperature: float = Field(0.7, ge=0, le=2)
    max_output_tokens: int = Field(900, ge=128, le=4096)
    timeout: float | None = Field(None, ge=2, le=40)
    retries: int | None = Field(None, ge=0, le=2)
    capabilities: set[Literal["text", "vision", "structured"]] = Field(default_factory=lambda: {"text", "structured"})
    enabled: bool = True


class Scenario(Strict):
    name: Short
    natural_language_instruction: Text
    customer_personality: Short = "Derive from the instruction"
    desired_outcome: str = Field("", max_length=500)
    known_facts: list[Annotated[str, StringConstraints(min_length=1, max_length=350)]] = Field(default_factory=list, max_length=20)
    language: Short = "English"
    frustration: int = Field(2, ge=1, le=5)
    response_delay: float = Field(1, ge=0, le=120)
    max_duration_minutes: int = Field(20, ge=1, le=180)
    max_messages: int = Field(20, ge=1, le=60)
    allow_escalation: bool = True
    accept_alternatives: bool = True
    approval_every_message: bool = False
    provider_id: AppID | None = None


class AttendedDraftRequest(Strict):
    support_message: Text
    customer_notes: str = Field("", max_length=3500)
    stage: Literal["intake", "agent"]


class AttendedDraftReply(Strict):
    reply: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)]


class SessionAction(Strict):
    action: Literal["start", "pause", "resume", "stop", "restart", "takeover"]
    scenario_id: AppID | None = None


class BatchAction(Strict):
    action: Literal["start", "pause", "resume", "stop"]
    mode: Literal["independent", "individual", "campaign"] = "independent"
    scenario_id: AppID | None = None
    assignments: dict[AppID, AppID] = Field(default_factory=dict, max_length=32)
    session_ids: list[AppID] = Field(default_factory=list, max_length=32)


class SessionUpdate(Strict):
    scenario_id: AppID | None = None
    natural_language_instruction: Text | None = None
    customer_personality: Short | None = None
    response_delay: float | None = Field(None, ge=0, le=120)


class ControlSettings(Strict):
    max_active_sessions: int = Field(4, ge=1, le=32)


class Approval(Strict):
    approve: bool


class ChatIdentity(Strict):
    tab_id: int = Field(ge=0)
    window_id: int = Field(ge=0)
    document_id: Identity
    chat_id: Identity
    adapter: Literal["first-party-v1"]
    origin: str = Field(max_length=300)


class ChatLine(Strict):
    dom_id: Identity
    sender: Literal["support", "customer"]
    text: Text


class DeviceEvent(Strict):
    type: Literal["SESSION_DISCOVERED", "CHAT_IDENTITY_CHANGED", "INCOMING_MESSAGE", "OUTGOING_MESSAGE",
                  "MESSAGE_SENT", "MESSAGE_SEND_FAILED", "CLAIM_SEND", "SESSION_ERROR"]
    event_id: AppID
    identity: ChatIdentity
    session_id: AppID | None = None
    conversation_id: AppID | None = None
    message_id: AppID | None = None
    revision: int | None = Field(None, ge=0)
    reason: str = Field("", max_length=200)
    line: ChatLine | None = None
    snapshot: list[ChatLine] = Field(default_factory=list, max_length=60)
    observed: list[Identity] = Field(default_factory=list, max_length=60)

    @field_validator("observed")
    @classmethod
    def no_duplicate_ids(cls, values):
        if len(values) != len(set(values)):
            raise ValueError("Observed message IDs must be unique")
        return values


class Draft(Strict):
    reply: str = Field("", max_length=650)
    objective: str = Field("", max_length=450)
    secondary_objective: str = Field("", max_length=450)
    personality: str = Field("", max_length=160)
    known_facts: list[Annotated[str, StringConstraints(max_length=250)]] = Field(default_factory=list, max_length=12)
    missing_facts: list[Annotated[str, StringConstraints(max_length=250)]] = Field(default_factory=list, max_length=8)
    pending_questions: list[Annotated[str, StringConstraints(max_length=250)]] = Field(default_factory=list, max_length=8)
    negotiation_state: str = Field("", max_length=400)
    resolution: Literal["open", "resolved", "partial", "unresolved"] = "open"
    evidence_sequence: int | None = None
    evidence_quote: str = Field("", max_length=450)
    requires_approval: bool = False
    wait_for_info: bool = False


METRICS = (
    "empathy", "communication", "problem_understanding", "policy_knowledge", "accuracy",
    "professionalism", "resolution", "escalation", "follow_up", "customer_satisfaction",
)


class Evaluation(Strict):
    scores: dict[str, int | None]
    strengths: list[str] = Field(max_length=8)
    weaknesses: list[str] = Field(max_length=8)
    missed_opportunities: list[str] = Field(max_length=8)
    coaching_suggestions: list[str] = Field(max_length=8)
    evaluation_summary: str = Field(max_length=1800)

    @model_validator(mode="after")
    def check_scores(self):
        if set(self.scores) != set(METRICS) or any(
            score is not None and not 1 <= score <= 5 for score in self.scores.values()
        ):
            raise ValueError("Each metric needs a 1–5 score or null")
        if any(len(item) > 350 for items in (
            self.strengths, self.weaknesses, self.missed_opportunities, self.coaching_suggestions
        ) for item in items):
            raise ValueError("Evaluation items must fit the report")
        return self
