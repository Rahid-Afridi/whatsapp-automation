import re
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .capabilities import OPERATIONS, PHONE_PATTERN


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Draft(Input):
    operation: str
    target: str = Field(min_length=1, max_length=160)
    phone: str = Field(default="", pattern=r"^(?:[1-9][0-9]{6,14})?$", max_length=15)
    text: str = Field(min_length=1, max_length=4096)
    due: datetime | None = None
    timezone: str = Field(default="UTC", max_length=100)

    @model_validator(mode="after")
    def validate_action(self):
        operation = OPERATIONS.get(self.operation)
        if operation is None:
            raise ValueError("Choose a supported action.")
        if self.phone and (not operation.direct_chat or not re.fullmatch(PHONE_PATTERN, self.phone)):
            raise ValueError("Use an international phone number only for direct chat actions.")
        if operation.requires_consent and not self.phone:
            raise ValueError("An international phone number is required for this action.")
        if self.due and self.due.utcoffset() is None:
            raise ValueError("An explicit UTC offset is required for the scheduled time.")
        return self

    @field_validator("timezone")
    @classmethod
    def check_zone(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError) as error:
            raise ValueError("Choose a valid IANA time zone.") from error
        return value


class AccountInput(Input):
    name: str = Field(min_length=1, max_length=100)


class ContactInput(Input):
    phone: str = Field(pattern=PHONE_PATTERN, max_length=15)
    name: str = Field(default="", max_length=100)
    label: str = Field(default="", max_length=50)
    consent: Literal["unknown", "opted_in", "opted_out", ""] = ""
    source: str = Field(default="", max_length=180)

    @model_validator(mode="after")
    def validate_consent(self):
        if self.consent and not self.source:
            raise ValueError("Provide evidence for the consent change.")
        return self


class ActivityInput(Input):
    phone: str = Field(pattern=PHONE_PATTERN, max_length=15)
    summary: str = Field(min_length=1, max_length=1024)
    direction: Literal["received", "sent"] = "received"


class ReviewInput(Input):
    decision: Literal["approve", "reject", "revise"]


class CompletionInput(Input):
    evidence: str = Field(min_length=1, max_length=500)
