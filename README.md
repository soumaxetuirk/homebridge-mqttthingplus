[![Discord](https://img.shields.io/discord/432663330281226270?color=728ED5&logo=discord&label=discord)](https://discord.gg/MTpeMC)

# Homebridge MQTT-Thing+
Homebridge MQTT-Thing+ is a Homebridge 2.x platform plugin for exposing the accessory types supported by the original MQTT-Thing plugin over MQTT.

The original implementation is preserved in [`upstream/`](upstream/). This project reuses its accessory and codec behavior while moving device registration to Homebridge's cached dynamic-platform API.

   * [Installation](#installation)
   * [Configuration](#configuration)
   * [Supported Accessories](#supported-accessories)
   * [Release notes](docs/ReleaseNotes.md)

## Alternatives

MQTT-Thing allows a wide range of Homekit accessory types to be integrated using MQTT, and has some quite flexible configuration options which are very helpful in many scenarios. However, if you want quick and simple integration with Zigbee devices exposed through Zigbee2MQTT you should also consider the [z2m plugin](https://z2m.dev/).

## Migration from MQTT-Thing

MQTT-Thing+ targets Homebridge 2.x and runs as the `mqttthingplus` platform. Move each existing MQTT-Thing object from the top-level `accessories` array into the platform's `devices` array. Keep its `name`, `type`, MQTT topics, codec, history, and other settings as they are. You can remove the old per-device `accessory` field for a tidy config; if it remains set to `"mqttthing"`, MQTT-Thing+ ignores it. The old top-level accessory list is not loaded by this platform.

```json
{
  "platforms": [
    {
      "platform": "mqttthingplus",
      "name": "mqttthingplus",
      "devices": [
        {
          "type": "lightbulb",
          "name": "Kitchen Light",
          "url": "mqtt://localhost:1883",
          "topics": {
            "getOn": "kitchen/light/state",
            "setOn": "kitchen/light/set"
          }
        }
      ]
    }
  ]
}
```

For migrated devices without an explicit `id`, the platform derives its UUID input from the original `mqttthing:<name>` identity. Keep device names unchanged during the initial migration. Back up Homebridge before moving entries, then verify HomeKit still recognizes each device before deleting the old plugin installation.

## Installation
Follow the instructions in [homebridge](https://www.npmjs.com/package/homebridge) for the homebridge server installation.
Install the plugin globally by typing:

    npm install -g homebridge-mqttthingplus

Installation through 
[Homebridge Config UI X](https://www.npmjs.com/package/homebridge-config-ui-x) is also supported (and recommended).

## Configuration
Configure the plugin in your homebridge `config.json` file. Most configuration settings can now also be entered using 
[Homebridge Config UI X](https://www.npmjs.com/package/homebridge-config-ui-x).

### Matter

When Matter is enabled for the Homebridge bridge, MQTT-Thing+ also registers supported devices with Matter. No per-device Matter setting is needed. Current Matter mappings cover on/off and dimmable lights, switches, outlets, humidity and temperature sensors, motion sensors, contact sensors, and leak sensors. Other device types continue to be available in HomeKit and are skipped for Matter until a matching mapping is added. Matter support must be enabled in the Homebridge bridge settings; Matter and HomeKit are separate pairings.

MQTT topics used fall into two categories:

   * Control topics, of the form `setXXX`, are published by MQTT-Thing in order to control device state (e.g. to turn on a light).
   * Status/notification topics, of the form `getXXX`, are published by the device to notify MQTT-Thing that something has occurred (e.g. that a sensor has detected something or a control topic action has been performed).

For further details, see [docs/Configuration.md](docs/Configuration.md) and [docs/Codecs.md](docs/Codecs.md).

## Supported Accessories

The following Homekit accessory types are supported by MQTT-Thing:

   * [Air Pressure Sensor](docs/Accessories.md#air-pressure-sensor)
   * [Air Purifier](docs/Accessories.md#air-purifier)
   * [Air Quality Sensor](docs/Accessories.md#air-quality-sensor)
   * [Carbon Dioxide Sensor](docs/Accessories.md#carbon-dioxide-sensor)
   * [Carbon Monoxide Sensor](docs/Accessories.md#carbon-monoxide-sensor)
   * [Contact Sensor](docs/Accessories.md#contact-sensor)
   * [Door](docs/Accessories.md#door)
   * [Doorbell](docs/Accessories.md#doorbell)
   * [Fan](docs/Accessories.md#fan)
   * [Fanv2](docs/Accessories.md#fanv2)
   * [Garage door opener](docs/Accessories.md#garage-door-opener)
   * [Heater Cooler](docs/Accessories.md#heater-cooler)
   * [Humidity Sensor](docs/Accessories.md#humidity-sensor)
   * [Irrigation System](docs/Accessories.md#irrigation-system)
   * [Leak Sensor](docs/Accessories.md#leak-sensor)
   * [Light bulb](docs/Accessories.md#light-bulb)
   * [Light Sensor](docs/Accessories.md#light-sensor)
   * [Lock Mechanism](docs/Accessories.md#lock-mechanism)
   * [Microphone](docs/Accessories.md#microphone)
   * [Motion Sensor](docs/Accessories.md#motion-sensor)
   * [Occupancy Sensor](docs/Accessories.md#occupancy-sensor)
   * [Outlet](docs/Accessories.md#outlet)
   * [Security System](docs/Accessories.md#security-system)
   * [Speaker](docs/Accessories.md#speaker)
   * [StatelessProgrammableSwitch](docs/Accessories.md#statelessprogrammableswitch)
   * [Switch](docs/Accessories.md#switch)
   * [Television](docs/Accessories.md#television)
   * [Temperature Sensor](docs/Accessories.md#temperature-sensor)
   * [Thermostat](docs/Accessories.md#thermostat)
   * [Valve (Sprinkler, Shower, Faucet)](docs/Accessories.md#valve)
   * [Weather Station](docs/Accessories.md#weather-station)
   * [Window](docs/Accessories.md#window)
   * [Window Covering (Blinds)](docs/Accessories.md#window-covering)
   
## Tested Configurations

Tested and working configurations for devices are available on the [Wiki](https://github.com/arachnetech/homebridge-mqttthing/wiki/Tested-Configurations).  Please add your working configurations for others.
