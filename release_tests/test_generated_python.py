import runpy
from pathlib import Path
from typing import Optional

import pytest
from pydantic import BaseModel, Field, StrictStr, field_validator


PATCH_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "patch-generated-python.py"

GENERATED_REQUEST = '''\
class Request(BaseModel):
    role: Optional[StrictStr] = Field(default=null, description="Omit or explicitly pass null.")
    scope: str = "default=null"

    @field_validator("role")
    def role_validate_enum(cls, value):
        if value is not None and value not in {"ADMIN", "MEMBER"}:
            raise ValueError("Unsupported role")
        return value

    @classmethod
    def from_dict(cls, obj):
        return cls.model_validate({
            "role": obj.get("role") if obj.get("role") is not None else null,
            "scope": obj.get("scope", "default=null"),
        })

    def to_dict(self):
        result = self.model_dump(exclude_none=True)
        if self.role is None and "role" in self.model_fields_set:
            result["role"] = None
        return result
'''


def test_nullable_default_compiles_and_preserves_explicit_role() -> None:
  normalize = runpy.run_path(str(PATCH_SCRIPT))["normalize_null_model_defaults"]
  generated = normalize(GENERATED_REQUEST)
  assert normalize(generated) == generated

  namespace = {
    "BaseModel": BaseModel,
    "Field": Field,
    "Optional": Optional,
    "StrictStr": StrictStr,
    "field_validator": field_validator,
  }
  exec(compile(generated, "<generated request>", "exec"), namespace)
  request = namespace["Request"]

  for fields in ({}, {"role": None}, {"role": "MEMBER"}, {"role": "ADMIN"}):
    expected = {"scope": "default=null", **fields}
    assert request(**fields).to_dict() == expected
    assert request.from_dict(fields).to_dict() == expected

  with pytest.raises(ValueError, match="Unsupported role"):
    request.from_dict({"role": ""})
