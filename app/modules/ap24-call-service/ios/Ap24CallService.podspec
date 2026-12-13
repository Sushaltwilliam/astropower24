Pod::Spec.new do |s|
  s.name           = 'Ap24CallService'
  s.version        = '0.2.0'
  s.summary        = 'Incoming consultation calls: PushKit VoIP pushes shown with CallKit'
  s.description    = 'Incoming consultation calls: PushKit VoIP pushes shown with CallKit'
  s.license        = 'MIT'
  s.author         = 'AstroPower24'
  s.homepage       = 'https://app.astropower24.com'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'CallKit', 'PushKit', 'AVFoundation'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
  s.source_files = "**/*.{h,m,swift}"
end
