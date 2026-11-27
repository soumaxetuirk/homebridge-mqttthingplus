import { MQTTThingPlatform } from './platform.js';

export default function initialize(api) {
  api.registerPlatform('mqttthingplus', MQTTThingPlatform);
}
