/*
 * 实战避错系统 · ESP32 传感器固件
 * ---------------------------------------------------------------
 * 功能：读取 DS18B20（温度）+ MQ-2（可燃气体）+ 火焰传感器（明火），
 *       登录后端拿 token 后，定时 POST 到 /api/v1/sensor/report。
 *
 * 接线（ESP32 DevKit）：
 *   DS18B20  数据线 -> GPIO4   （配 4.7kΩ 上拉到 3.3V）
 *   MQ-2     AO     -> GPIO34  （ADC 模拟量，35 是纯输入无内部上拉，用 34）
 *   火焰传感器 DO    -> GPIO5   （数字量，输出 0=有火 / 1=无火，按模块实际调）
 *   VCC 接 3.3V / 5V（按模块标注），GND 共地
 *
 * 依赖库（Arduino 库管理器安装）：
 *   - ArduinoJson      by Benoit Blanchon
 *   - OneWire          by Paul Stoffregen
 *   - DallasTemperature by Miles Burton
 *   （WiFi / HTTPClient 为 ESP32 内置，无需额外安装）
 *
 * 使用前必改：下方 WiFi 与后端地址、账号密码。
 */

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>

// ==================== 配置区（必改） ====================
const char* WIFI_SSID     = "e-mail";
const char* WIFI_PASS     = "chy2119850536";

// 后端地址：电脑跑后端时用局域网 IP；部署到服务器就填域名
// 注意结尾不带 /api/v1，代码里会拼
const char* SERVER_HOST   = "http://192.168.87.214:8001";
const char* LOGIN_USER    = "student";
const char* LOGIN_PASS    = "123456";

// 采样/上报间隔（毫秒）
const unsigned long REPORT_INTERVAL = 3000;

// 引脚定义
#define PIN_DS18B20 4
#define PIN_MQ2     34   // ADC1 通道，ESP32 可用 GPIO 32~39 里的 ADC1
#define PIN_FLAME   5

// MQ-2 校准：把 AO 原始读数(0~4095)映射成 %LEL 的参考比例。
// MQ-2 是定性传感器，这里按"百分比相对变化"折算，非精确 ppm。
// 上电预热后、干净空气下读到的 raw 值填到 MQ2_CLEAN_AIR，超标的比例由系数放大。
const int   MQ2_CLEAN_AIR = 1800;  // 干净空气下的基准读数（需实际标定）
const float MQ2_SCALE     = 0.05;  // 每 100 个 ADC 点约当 5%LEL（示意，需实测微调）

// ==================== 全局变量 ====================
OneWire oneWire(PIN_DS18B20);
DallasTemperature ds(&oneWire);

String g_token = "";       // 缓存的 JWT
unsigned long g_lastReport = 0;
int g_fireCount = 0;       // 火焰连续检测次数（消抖）

// ==================== 登录拿 token ====================
bool login() {
  if (WiFi.status() != WL_CONNECTED) return false;

  HTTPClient http;
  String url = String(SERVER_HOST) + "/api/v1/auth/login";
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.setTimeout(10000);

  StaticJsonDocument<256> body;
  body["username"] = LOGIN_USER;
  body["password"] = LOGIN_PASS;
  String payload;
  serializeJson(body, payload);

  int code = http.POST(payload);
  bool ok = false;
  if (code == 200) {
    // 响应形如 {"code":200,"data":{"token":"..."}}
    StaticJsonDocument<1024> doc;
    if (deserializeJson(doc, http.getStream()) == DeserializationError::Ok) {
      const char* t = doc["data"]["token"];
      if (t) {
        g_token = String(t);
        ok = true;
      }
    }
  }
  http.end();
  Serial.printf("[login] HTTP %d %s\n", code, ok ? "OK" : "FAIL");
  return ok;
}

// ==================== 上报单个传感器 ====================
// 返回后端判定的 level（"none"/"low"/"medium"/"high"），失败返回空串
String report(const char* sensor, float value) {
  if (g_token.length() == 0) return "";

  HTTPClient http;
  String url = String(SERVER_HOST) + "/api/v1/sensor/report";
  http.begin(url);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", "Bearer " + g_token);
  http.setTimeout(10000);

  StaticJsonDocument<256> body;
  body["sensor"] = sensor;
  body["value"]  = value;
  String payload;
  serializeJson(body, payload);

  int code = http.POST(payload);
  String level = "";
  if (code == 200) {
    StaticJsonDocument<1536> doc;
    if (deserializeJson(doc, http.getStream()) == DeserializationError::Ok) {
      level = doc["data"]["level"] | "";
    }
  } else if (code == 401) {
    // token 失效：清空，触发重新登录
    g_token = "";
    Serial.println("[report] 401 token 失效，将重新登录");
  }
  http.end();
  return level;
}

// ==================== 读取各传感器 ====================
float readTemperature() {
  ds.requestTemperatures();
  float t = ds.getTempCByIndex(0);
  if (t == DEVICE_DISCONNECTED_C || t < -50) return -999; // 无效值
  return t;
}

float readGasPercent() {
  // MQ-2 需要预热；这里做简单滑动平均降低噪声
  long sum = 0;
  for (int i = 0; i < 5; i++) { sum += analogRead(PIN_MQ2); delay(10); }
  int raw = sum / 5;
  // 相对干净空气的增量折算成 %LEL
  float delta = raw - MQ2_CLEAN_AIR;
  if (delta < 0) delta = 0;
  return delta * MQ2_SCALE;
}

bool readFlame() {
  // 火焰模块 DO 通常输出：检测到火 = 0（低电平）；不同模块极性可能相反，按实际调
  return digitalRead(PIN_FLAME) == 0;
}

// ==================== 主流程 ====================
void setup() {
  Serial.begin(115200);
  pinMode(PIN_FLAME, INPUT);

  // 初始化 DS18B20
  ds.begin();

  // 连 WiFi
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("[wifi] 连接 %s", WIFI_SSID);
  int tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 40) {
    delay(500);
    Serial.print(".");
    tries++;
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[wifi] 已连接 IP=%s\n", WiFi.localIP().toString().c_str());
  } else {
    Serial.println("[wifi] 连接失败，请检查 SSID/密码");
    return;
  }

  // 首次登录
  login();
  Serial.println("[init] MQ-2 预热约 1 分钟，等待读数稳定…");
}

void loop() {
  // WiFi 断了就重连
  if (WiFi.status() != WL_CONNECTED) {
    delay(2000);
    WiFi.reconnect();
    return;
  }
  // 没 token 就重登
  if (g_token.length() == 0) {
    if (!login()) { delay(5000); return; }
  }

  unsigned long now = millis();
  if (now - g_lastReport < REPORT_INTERVAL) return;
  g_lastReport = now;

  // ---- 1) 温度 ----
  float temp = readTemperature();
  if (temp != -999) {
    String lv = report("temperature", temp);
    Serial.printf("[温度] %.1f℃ -> %s\n", temp, lv.length() ? lv.c_str() : "上报失败");
  }

  // ---- 2) 可燃气体 ----
  float gas = readGasPercent();
  String lv2 = report("flammable_gas", gas);
  Serial.printf("[气体] %.1f%%LEL -> %s\n", gas, lv2.length() ? lv2.c_str() : "上报失败");

  // ---- 3) 火焰（消抖：连续 2 次检测到才上报）----
  if (readFlame()) {
    g_fireCount++;
    if (g_fireCount >= 2) {
      String lv3 = report("flame", 1);
      Serial.printf("[火焰] 检测到明火 -> %s\n", lv3.length() ? lv3.c_str() : "上报失败");
      g_fireCount = 2; // 保持，避免重复触发
    }
  } else {
    g_fireCount = 0;
    report("flame", 0);
  }
}
