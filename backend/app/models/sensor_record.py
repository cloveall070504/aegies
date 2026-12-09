"""传感器记录模型：ESP32 上报的传感器数据落库，供实时看板与历史曲线查询。"""
from sqlalchemy import Column, DateTime, Float, Integer, String, func

from app.database import Base


class SensorRecord(Base):
    __tablename__ = "sensor_records"

    id = Column(Integer, primary_key=True, index=True)
    sensor = Column(String(32), index=True, nullable=False)  # temperature / flammable_gas / toxic_gas / flame
    value = Column(Float, default=0)
    level = Column(String(16), default="none")  # none / low / medium / high
    must_warn = Column(Integer, default=0)      # 1=触发告警
    created_at = Column(DateTime, server_default=func.now(), index=True)

    def to_dict(self):
        return {
            "id": self.id,
            "sensor": self.sensor,
            "value": self.value,
            "level": self.level,
            "must_warn": int(self.must_warn or 0),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
