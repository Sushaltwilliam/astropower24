import { registerWebModule, NativeModule } from 'expo';

// Ap24CallServiceModule is not available on the web platform.
class Ap24CallServiceModule extends NativeModule<{}> {}

export default registerWebModule(Ap24CallServiceModule, 'Ap24CallServiceModule');
