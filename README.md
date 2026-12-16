[![npm version](https://badgen.net/npm/v/homebridge-mqttthingplus/latest)](https://www.npmjs.com/package/homebridge-mqttthingplus)
[![npm weekly downloads](https://badgen.net/npm/dw/homebridge-mqttthingplus)](https://www.npmjs.com/package/homebridge-mqttthingplus)
[![npm total downloads](https://badgen.net/npm/dt/homebridge-mqttthingplus)](https://www.npmjs.com/package/homebridge-mqttthingplus)

# Homebridge MQTT-ThingPlus
Homebridge MQTT-ThingPlus is a ported plugin [MQTT-Thing plugin](https://github.com/arachnetech/homebridge-mqttthing) for Homebridge allowing the integration of many different accessory types using MQTT.

Special thanks to [arachnetech](https://github.com/arachnetech) for all the hard works , I merely tried to port it.

This project reuses its accessory and codec behavior so most of the configuration and working remains the same as MQTT-Thing plugin.
Also matter support is added initially and will be improved over the time.
   * [Installation](#installation)
   * [Configuration](#configuration)
   * [Supported Accessories](#supported-accessories)
   * [Release notes](docs/ReleaseNotes.md)


## Migration from MQTT-Thing

MQTT-ThingPlus supports Homebridge 2 and runs as the `mqttthingplus` platform. Move each existing MQTT-Thing object from the top-level `accessories` array into the platform's `devices` array. Keep its `name`, `type`, MQTT topics, codec, history, and other settings as they are. You can remove the old per-device `accessory` field for a tidy config; if it remains, MQTT-ThingPlus ignores it. 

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

When Matter is enabled for the Homebridge bridge, MQTT-ThingPlus also registers supported devices with Matter. No per-device Matter setting is needed. Current Matter mappings cover on/off and dimmable lights, switches, outlets, humidity and temperature sensors, motion sensors, contact sensors, leak sensors, and air quality sensors. Air quality sensors expose PM2.5 when `getPM2_5Density` is configured. Outlet power, voltage, current, and cumulative energy measurements are included when their matching MQTT topics are configured. Other device types continue to be available in HomeKit and are skipped for Matter until a matching mapping is added. Matter support must be enabled in the Homebridge bridge settings; Matter and HomeKit are separate pairings.

MQTT topics used fall into two categories:

   * Control topics, of the form `setXXX`, are published by MQTT-Thing in order to control device state (e.g. to turn on a light).
   * Status/notification topics, of the form `getXXX`, are published by the device to notify MQTT-Thing that something has occurred (e.g. that a sensor has detected something or a control topic action has been performed).

For further details, see [docs/Configuration.md](docs/Configuration.md) and [docs/Codecs.md](docs/Codecs.md).

## Supported Accessories

The following Homekit accessory types are supported by MQTT-ThingPlus:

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
   

