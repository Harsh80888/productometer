package com.productometer.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.RingtoneManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends AppCompatActivity implements SensorEventListener {

    public static final String CHANNEL_ID_ALARMS = "productometer_study_alarms_v3";
    public static final String CHANNEL_ID_FOCUS = "productometer_focus";
    public static final String CHANNEL_ID_GENERAL = "productometer_general_v1";
    private static final int PERMISSION_REQUEST_CODE = 200;

    public static int liveStepCount = 0;
    private static int initialSensorSteps = -1;

    public static void resetSteps() {
        liveStepCount = 0;
        initialSensorSteps = -1;
    }

    private WebView webView;
    private WebAppInterface webAppInterface;
    private SensorManager sensorManager;
    private Sensor stepSensor;
    private Sensor stepDetectorSensor;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Immersive status bar styling
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("#030305"));
        window.setNavigationBarColor(Color.parseColor("#030305"));

        setContentView(R.layout.activity_main);

        createNotificationChannels();
        AlarmReceiver.ensureAlarmChannel(this);
        AlarmReceiver.scheduleNextMorningWakeupAlarm(this);
        requestEssentialPermissions();
        setupHardwareStepSensor();

        webView = findViewById(R.id.webView);
        configureWebView();

        webAppInterface = new WebAppInterface(this);
        webAppInterface.attachWebView(webView);
        webView.addJavascriptInterface(webAppInterface, "AndroidBridge");

        handleIntentTarget(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        AlarmReceiver.stopAlarm();
        handleIntentTarget(intent);
    }

    private void handleIntentTarget(Intent intent) {
        if (intent != null && intent.getBooleanExtra("from_session_alarm", false)) {
            AlarmReceiver.stopAlarm();
            webView.loadUrl("file:///android_asset/index.html?view=tiles&openDialog=focus");
        } else if (intent != null && "run".equals(intent.getStringExtra("openSection"))) {
            webView.loadUrl("file:///android_asset/Features/Health_Tracker/index.html?section=run");
        } else if (intent != null && "tiles".equals(intent.getStringExtra("openView"))) {
            webView.loadUrl("file:///android_asset/index.html?view=tiles");
        } else if (intent != null && "voice".equals(intent.getStringExtra("openView"))) {
            webView.loadUrl("file:///android_asset/index.html?view=voice");
        } else if (intent != null && "ai".equals(intent.getStringExtra("openView"))) {
            webView.loadUrl("file:///android_asset/index.html?view=ai");
        } else if (webView.getUrl() == null) {
            webView.loadUrl("file:///android_asset/index.html?view=ai");
        }
    }

    private void setupHardwareStepSensor() {
        try {
            sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
            if (sensorManager != null) {
                stepSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
                stepDetectorSensor = sensorManager.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR);
                registerStepSensorListener();
            }
        } catch (Exception ignored) {}
    }

    private void registerStepSensorListener() {
        if (sensorManager == null) return;
        if (stepSensor != null) {
            sensorManager.registerListener(this, stepSensor, SensorManager.SENSOR_DELAY_UI);
        } else if (stepDetectorSensor != null) {
            sensorManager.registerListener(this, stepDetectorSensor, SensorManager.SENSOR_DELAY_UI);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();

        // Core execution & rendering settings
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Responsive mobile viewport scaling (True 1:1 mobile scaling - prevents bloated/lengthy screens)
        settings.setUseWideViewPort(false);
        settings.setLoadWithOverviewMode(false);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        // GPS Geolocation enablement
        settings.setGeolocationEnabled(true);
        settings.setGeolocationDatabasePath(getFilesDir().getPath());

        // Audio & local file policy unlocking
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);

        // Dark background matching cyberpunk palette
        webView.setBackgroundColor(Color.parseColor("#030305"));
        webView.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url.startsWith("file:///android_asset/")) {
                    return false;
                }
                try {
                    android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url));
                    startActivity(intent);
                    return true;
                } catch (Exception e) {
                    return false;
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                // Grant geolocation directly to local webview
                callback.invoke(origin, true, false);
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                request.grant(request.getResources());
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                return super.onConsoleMessage(consoleMessage);
            }
        });
    }

    private void createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;

            NotificationChannel alarmChannel = new NotificationChannel(
                    CHANNEL_ID_ALARMS,
                    "Study Alarms & Objective Reminders",
                    NotificationManager.IMPORTANCE_HIGH
            );
            alarmChannel.setDescription("Rings when a scheduled Day Planner study session begins");
            alarmChannel.enableLights(true);
            alarmChannel.setLightColor(Color.CYAN);
            alarmChannel.enableVibration(true);
            alarmChannel.setVibrationPattern(new long[]{0, 500, 200, 500, 200, 500});

            Uri alarmSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
            if (alarmSoundUri == null) {
                alarmSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            }
            AudioAttributes audioAttributes = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .build();
            alarmChannel.setSound(alarmSoundUri, audioAttributes);
            manager.createNotificationChannel(alarmChannel);

            NotificationChannel focusChannel = new NotificationChannel(
                    CHANNEL_ID_FOCUS,
                    "Active Study Focus Session",
                    NotificationManager.IMPORTANCE_LOW
            );
            focusChannel.setDescription("Ongoing status bar countdown while study timer is active");
            manager.createNotificationChannel(focusChannel);

            NotificationChannel generalChannel = new NotificationChannel(
                    CHANNEL_ID_GENERAL,
                    "Productometer Notifications",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            generalChannel.setDescription("Gentle alerts, mission completions, and bedtime notifications");
            generalChannel.enableLights(true);
            generalChannel.setLightColor(Color.CYAN);
            generalChannel.enableVibration(true);
            generalChannel.setVibrationPattern(new long[]{0, 200, 100, 200});

            Uri notifSoundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            if (notifSoundUri != null) {
                AudioAttributes notifAttrs = new AudioAttributes.Builder()
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .build();
                generalChannel.setSound(notifSoundUri, notifAttrs);
            }
            manager.createNotificationChannel(generalChannel);
        }
    }

    private void requestEssentialPermissions() {
        List<String> permissionsNeeded = new ArrayList<>();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissionsNeeded.add(Manifest.permission.ACCESS_FINE_LOCATION);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissionsNeeded.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.ACTIVITY_RECOGNITION);
            }
        }

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            permissionsNeeded.add(Manifest.permission.RECORD_AUDIO);
        }

        if (!permissionsNeeded.isEmpty()) {
            ActivityCompat.requestPermissions(this, permissionsNeeded.toArray(new String[0]), PERMISSION_REQUEST_CODE);
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event.sensor.getType() == Sensor.TYPE_STEP_COUNTER) {
            int totalSteps = (int) event.values[0];
            if (initialSensorSteps < 0) {
                initialSensorSteps = totalSteps;
            }
            liveStepCount = Math.max(0, totalSteps - initialSensorSteps);
        } else if (event.sensor.getType() == Sensor.TYPE_STEP_DETECTOR) {
            if (event.values[0] == 1.0f) {
                liveStepCount++;
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        AlarmReceiver.stopAlarm();

        try {
            SharedPreferences prefs = getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean focusActive = prefs.getBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false);
            long focusEndTime = prefs.getLong("focus_session_end_time", 0L);
            if (!focusActive || System.currentTimeMillis() >= focusEndTime) {
                prefs.edit().putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false).remove("focus_session_end_time").apply();
                ShortsReelsBlockerService.isFocusSessionOngoing = false;
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(2001);
                }
            }
        } catch (Throwable ignored) {}

        if (webView != null) {
            webView.onResume();
            webView.post(() -> {
                try {
                    webView.evaluateJavascript(
                        "(function() {" +
                        "  try { if (typeof window.refreshDigitalWellbeingDashboard === 'function') window.refreshDigitalWellbeingDashboard(); } catch(e){}" +
                        "  try { if (typeof window.syncFeatureCardLiveMetrics === 'function') window.syncFeatureCardLiveMetrics(); } catch(e){}" +
                        "  try { window.dispatchEvent(new Event('focus')); } catch(e){}" +
                        "  try { window.dispatchEvent(new Event('visibilitychange')); } catch(e){}" +
                        "})();",
                        null
                    );
                } catch (Throwable ignored) {}
            });
        }
        registerStepSensorListener();
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webAppInterface != null) webAppInterface.stopSpeaking();
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webAppInterface != null) {
            webAppInterface.cleanupVoice();
        }
        if (sensorManager != null) {
            sensorManager.unregisterListener(this);
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
