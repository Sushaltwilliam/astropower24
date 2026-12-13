import { NativeModule, requireNativeModule } from 'expo';

declare class Ap24CallServiceModule extends NativeModule<{}> {
  start(consultationId: string): void;
  stop(): void;
}

export default requireNativeModule<Ap24CallServiceModule>('Ap24CallService');
