package com.productometer.app;

import android.app.AlarmManager;
import android.app.AppOpsManager;
import android.app.PendingIntent;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.HashSet;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class WebAppInterface {

    private static final Map<String, String> ICON_CACHE = new ConcurrentHashMap<>();
    private final Context context;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebView attachedWebView;
    private SpeechRecognizer speechRecognizer;
    private TextToSpeech textToSpeech;
    private boolean ttsReady = false;
    private String pendingTtsText = null;

    public WebAppInterface(Context context) {
        this.context = context.getApplicationContext();
    }

    public void attachWebView(WebView webView) {
        this.attachedWebView = webView;
    }

    /**
     * Confirms to web JavaScript that it is running inside the native Android App wrapper.
     */
    @JavascriptInterface
    public boolean isNativeApp() {
        return true;
    }

    /**
     * Native haptic feedback trigger for buttons and clock drums.
     */
    @JavascriptInterface
    public void vibrate(long milliseconds) {
        try {
            Vibrator vibrator = (Vibrator) context.getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null && vibrator.hasVibrator()) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createOneShot(milliseconds, VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    vibrator.vibrate(milliseconds);
                }
            }
        } catch (Exception ignored) {}
    }

    /**
     * Displays a native Android toast notification.
     */
    @JavascriptInterface
    public void showToast(String message) {
        try {
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show();
        } catch (Exception ignored) {}
    }

    /**
     * Reads hardware step count measured by device step sensor.
     */
    @JavascriptInterface
    public int getStepCount() {
        return MainActivity.liveStepCount;
    }

    /**
     * Resets hardware step counter for a new workout/running session.
     */
    @JavascriptInterface
    public void resetStepCount() {
        MainActivity.resetSteps();
    }

    /**
     * Silences any active alarm ringtone immediately.
     */
    @JavascriptInterface
    public void stopAlarm() {
        AlarmReceiver.stopAlarm();
    }

    /**
     * Checks if the user has granted PACKAGE_USAGE_STATS permission for Digital Wellbeing stats.
     */
    @JavascriptInterface
    public boolean hasUsageStatsPermission() {
        try {
            AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps != null) {
                int mode;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    mode = appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
                } else {
                    mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.getPackageName());
                }
                if (mode == AppOpsManager.MODE_ALLOWED) return true;
            }

            // Secondary check: query rolling 24-hour usage stats to see if system permits access
            UsageStatsManager usm = (UsageStatsManager) context.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm != null) {
                long now = System.currentTimeMillis();
                long rolling24h = Math.max(0L, now - 86400000L);
                List<UsageStats> list = usm.queryUsageStats(UsageStatsManager.INTERVAL_BEST, rolling24h, now);
                if (list != null && !list.isEmpty()) {
                    for (UsageStats u : list) {
                        if (u != null && u.getTotalTimeInForeground() > 0) return true;
                    }
                }
                Map<String, UsageStats> agg = usm.queryAndAggregateUsageStats(rolling24h, now);
                if (agg != null && !agg.isEmpty()) {
                    for (UsageStats u : agg.values()) {
                        if (u != null && u.getTotalTimeInForeground() > 0) return true;
                    }
                }
            }
            return false;
        } catch (Throwable e) {
            return false;
        }
    }

    /**
     * Opens Android System Settings directly to the Usage Access configuration screen.
     */
    @JavascriptInterface
    public void openUsageAccessSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception e) {
            showToast("Please enable Usage Access in Settings");
        }
    }

    /**
     * Resolves human-readable clean application labels rather than raw package IDs.
     */
    private String getFriendlyAppName(PackageManager pm, String pkgName) {
        if (pkgName == null) return "Unknown";
        switch (pkgName) {
            case "com.google.android.youtube": return "YouTube";
            case "com.whatsapp": return "WhatsApp";
            case "com.instagram.android": return "Instagram";
            case "com.facebook.katana": return "Facebook";
            case "com.facebook.orca": return "Messenger";
            case "com.android.chrome": return "Google Chrome";
            case "com.google.android.apps.messaging": return "Messages";
            case "com.google.android.gm": return "Gmail";
            case "com.google.android.apps.maps": return "Google Maps";
            case "com.spotify.music": return "Spotify";
            case "com.snapchat.android": return "Snapchat";
            case "com.twitter.android": return "X (Twitter)";
            case "org.telegram.messenger": return "Telegram";
            case "com.netflix.mediaclient": return "Netflix";
            case "com.reddit.frontpage": return "Reddit";
            case "com.google.android.apps.photos": return "Google Photos";
            case "com.google.android.apps.docs": return "Google Drive";
            case "com.google.android.calendar": return "Google Calendar";
            case "com.google.android.deskclock": return "Clock";
            case "com.google.android.calculator": return "Calculator";
        }

        try {
            ApplicationInfo appInfo = pm.getApplicationInfo(pkgName, 0);
            String label = pm.getApplicationLabel(appInfo).toString();
            if (label != null && !label.trim().isEmpty() && !label.equals(pkgName)) {
                return label;
            }
        } catch (Exception ignored) {}

        try {
            String[] segments = pkgName.split("\\.");
            if (segments.length > 0) {
                String segment = segments[segments.length - 1];
                if (segment.equalsIgnoreCase("android") && segments.length > 1) {
                    segment = segments[segments.length - 2];
                }
                if (segment.length() > 0) {
                    return Character.toUpperCase(segment.charAt(0)) + segment.substring(1).replace("_", " ");
                }
            }
        } catch (Exception ignored) {}

        return pkgName;
    }

    /**
     * Queries actual daily app screen time from Android UsageStatsManager (from 00:00 midnight to now).
     * Returns a JSON array of real apps with clean label, package name, and foreground seconds.
     */
    /**
     * Extracts an application's native icon as a compact Base64 PNG data URL.
     */
    private String getAppIconBase64(PackageManager pm, String pkgName) {
        if (pkgName == null || pkgName.isEmpty()) return null;
        if (ICON_CACHE.containsKey(pkgName)) {
            return ICON_CACHE.get(pkgName);
        }
        try {
            Drawable drawable = pm.getApplicationIcon(pkgName);
            if (drawable == null) return null;

            int w = drawable.getIntrinsicWidth() > 0 ? drawable.getIntrinsicWidth() : 96;
            int h = drawable.getIntrinsicHeight() > 0 ? drawable.getIntrinsicHeight() : 96;
            w = Math.min(Math.max(w, 48), 192);
            h = Math.min(Math.max(h, 48), 192);

            Bitmap bitmap;
            if (drawable instanceof BitmapDrawable) {
                bitmap = ((BitmapDrawable) drawable).getBitmap();
            } else {
                bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bitmap);
                drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
                drawable.draw(canvas);
            }
            if (bitmap == null) return null;

            // Scale to 64x64 for crystal-clear retina rendering
            Bitmap scaled = Bitmap.createScaledBitmap(bitmap, 64, 64, true);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.PNG, 90, baos);
            byte[] bytes = baos.toByteArray();
            String base64Result = "data:image/png;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
            ICON_CACHE.put(pkgName, base64Result);
            return base64Result;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /**
     * Identifies if a package belongs to a game based on Android categories, flags, and known patterns.
     */
    public static boolean isGameApp(PackageManager pm, String pkgName, String appLabel) {
        try {
            ApplicationInfo appInfo = pm.getApplicationInfo(pkgName, 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (appInfo.category == ApplicationInfo.CATEGORY_GAME) {
                    return true;
                }
            }
            if ((appInfo.flags & ApplicationInfo.FLAG_IS_GAME) != 0) {
                return true;
            }
        } catch (Exception ignored) {}

        String combined = ((pkgName != null ? pkgName : "") + " " + (appLabel != null ? appLabel : "")).toLowerCase();
        return combined.contains("game") || combined.contains("chess") || combined.contains("daman") ||
               combined.contains("pubg") || combined.contains("freefire") || combined.contains("ludo") ||
               combined.contains("candycrush") || combined.contains("subway") || combined.contains("roblox") ||
               combined.contains("minecraft") || combined.contains("clash") || combined.contains("asphalt") ||
               combined.contains("bgmi") || combined.contains("fifa") || combined.contains("pes") ||
               combined.contains("supercell") || combined.contains("gameloft") || combined.contains("ea.games") ||
               combined.contains("unity3d") || combined.contains("epicgames") || combined.contains("puzzle") ||
               combined.contains("arcade") || combined.contains("casino") || combined.contains("poker") ||
               combined.contains("teenpatti");
    }

    /**
     * Determines whether an application has mandatory compulsory screen limits (FB, IG, Games).
     */
    public static boolean isCompulsoryApp(PackageManager pm, String pkgName, String appLabel, boolean isGame) {
        if (isGame) return true;
        String combined = ((pkgName != null ? pkgName : "") + " " + (appLabel != null ? appLabel : "")).toLowerCase();
        return pkgName.equals("com.facebook.katana") || pkgName.equals("com.facebook.lite") ||
               pkgName.equals("com.facebook.orca") || pkgName.equals("com.instagram.android") ||
               pkgName.equals("com.instagram.lite") || combined.contains("facebook") ||
               combined.contains("instagram");
    }

    public static boolean isMetaApp(String pkgName, String appLabel) {
        if (pkgName == null) return false;
        String p = pkgName.toLowerCase();
        String l = (appLabel != null ? appLabel : "").toLowerCase();
        return p.contains("whatsapp") || p.contains("instagram") ||
               p.contains("facebook") || p.contains("orca") ||
               p.contains("messenger") || p.contains("threads") ||
               p.contains("barcelona") ||
               l.contains("whatsapp") || l.contains("instagram") ||
               l.contains("facebook") || l.contains("messenger") ||
               l.contains("threads");
    }

    public static boolean isYouTubeApp(String pkgName) {
        return "com.google.android.youtube".equals(pkgName) ||
               (pkgName != null && pkgName.toLowerCase().contains("youtube"));
    }

    public static boolean isBrowserApp(String pkgName) {
        return ShortsReelsBlockerService.isBrowserPackage(pkgName);
    }

    /**
     * Authoritative daily foreground screen time helper using Android OS kernel UsageStats.
     */
    public static long getAppTodayForegroundMs(Context context, String packageName) {
        try {
            UsageStatsManager usm = (UsageStatsManager) context.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) return 0L;

            Calendar calendar = Calendar.getInstance();
            calendar.set(Calendar.HOUR_OF_DAY, 0);
            calendar.set(Calendar.MINUTE, 0);
            calendar.set(Calendar.SECOND, 0);
            calendar.set(Calendar.MILLISECOND, 0);
            long startOfDay = calendar.getTimeInMillis();
            long now = System.currentTimeMillis();

            // 1. Direct aggregated query (official OS rollup)
            Map<String, UsageStats> map = usm.queryAndAggregateUsageStats(startOfDay, now);
            if (map != null && map.containsKey(packageName)) {
                UsageStats u = map.get(packageName);
                if (u != null && u.getTotalTimeInForeground() > 0) {
                    return u.getTotalTimeInForeground();
                }
            }

            // 2. Daily interval query
            List<UsageStats> statsList = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, startOfDay, now);
            if (statsList != null) {
                long total = 0L;
                for (UsageStats u : statsList) {
                    if (u != null && packageName.equals(u.getPackageName())) {
                        if (u.getLastTimeUsed() >= startOfDay || u.getLastTimeStamp() >= startOfDay) {
                            total += u.getTotalTimeInForeground();
                        }
                    }
                }
                if (total > 0) return total;
            }

            // 3. Authoritative UsageEvents stream fallback
            long queryStart = Math.max(0L, startOfDay - (15 * 60 * 1000L));
            UsageEvents events = usm.queryEvents(queryStart, now);
            if (events != null) {
                UsageEvents.Event event = new UsageEvents.Event();
                long totalMs = 0L;
                long sessionStart = 0L;
                boolean inFg = false;
                while (events.hasNextEvent()) {
                    events.getNextEvent(event);
                    if (!packageName.equals(event.getPackageName())) continue;
                    int type = event.getEventType();
                    long time = event.getTimeStamp();
                    if (type == UsageEvents.Event.ACTIVITY_RESUMED || type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        sessionStart = Math.max(time, startOfDay);
                        inFg = true;
                    } else if (type == UsageEvents.Event.ACTIVITY_PAUSED || type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                        if (inFg && sessionStart > 0) {
                            long delta = time - sessionStart;
                            if (delta > 0 && delta < 12 * 3600 * 1000L) {
                                totalMs += delta;
                            }
                        }
                        inFg = false;
                        sessionStart = 0L;
                    }
                }
                if (inFg && sessionStart > 0 && now > sessionStart) {
                    totalMs += (now - sessionStart);
                }
                if (totalMs > 0) return totalMs;
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
        return 0L;
    }

    /**
     * Queries actual daily app screen time from Android UsageStatsManager (ground truth).
     * Replicates Android Digital Wellbeing & Parental Controls by executing an authoritative
     * UsageEvents timeline simulation bounded by screen on/off intervals.
     */
    @JavascriptInterface
    public String getRealAppUsageStats() {
        try {
            UsageStatsManager usageStatsManager = (UsageStatsManager) context.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usageStatsManager == null) return "[]";

            Calendar calendar = Calendar.getInstance();
            calendar.set(Calendar.HOUR_OF_DAY, 0);
            calendar.set(Calendar.MINUTE, 0);
            calendar.set(Calendar.SECOND, 0);
            calendar.set(Calendar.MILLISECOND, 0);
            long startOfDay = calendar.getTimeInMillis();
            long now = System.currentTimeMillis();

            PackageManager pm = context.getPackageManager();
            Map<String, Long> foregroundTimeMap = new HashMap<>();

            // Identify all launcher packages to filter out home screen wallpaper time
            Set<String> launcherPackages = new HashSet<>();
            try {
                Intent homeIntent = new Intent(Intent.ACTION_MAIN);
                homeIntent.addCategory(Intent.CATEGORY_HOME);
                List<ResolveInfo> launchers = pm.queryIntentActivities(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
                if (launchers != null) {
                    for (ResolveInfo ri : launchers) {
                        if (ri.activityInfo != null && ri.activityInfo.packageName != null) {
                            launcherPackages.add(ri.activityInfo.packageName);
                        }
                    }
                }
                ResolveInfo defaultLauncher = pm.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
                if (defaultLauncher != null && defaultLauncher.activityInfo != null) {
                    launcherPackages.add(defaultLauncher.activityInfo.packageName);
                }
            } catch (Throwable ignored) {}

            // Ground Truth Engine: Pure UsageEvents timeline starting 15 minutes before midnight to now (proven in v1.0.9 & v1.1.4)
            try {
                long queryStart = Math.max(0L, startOfDay - (15 * 60 * 1000L));
                UsageEvents events = usageStatsManager.queryEvents(queryStart, now);
                UsageEvents.Event event = new UsageEvents.Event();

                String currentForegroundPkg = null;
                String lastKnownPkg = null;
                long currentSessionStart = startOfDay;
                boolean isScreenInteractive = true;

                while (events != null && events.hasNextEvent()) {
                    events.getNextEvent(event);
                    int type = event.getEventType();
                    long time = event.getTimeStamp();
                    String pkg = event.getPackageName();

                    // Pre-midnight events: seed active foreground state crossing midnight
                    if (time < startOfDay) {
                        if (type == UsageEvents.Event.SCREEN_NON_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_SHOWN) {
                            isScreenInteractive = false;
                            currentForegroundPkg = null;
                        } else if (type == UsageEvents.Event.SCREEN_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_HIDDEN) {
                            isScreenInteractive = true;
                        } else if (type == UsageEvents.Event.ACTIVITY_RESUMED || type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                            currentForegroundPkg = pkg;
                            lastKnownPkg = pkg;
                            isScreenInteractive = true;
                        } else if (type == UsageEvents.Event.ACTIVITY_PAUSED || type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                            if (pkg != null && pkg.equals(currentForegroundPkg)) {
                                currentForegroundPkg = null;
                            }
                        }
                        currentSessionStart = startOfDay;
                        continue;
                    }

                    // Events at or after startOfDay (00:00:00 midnight)
                    if (type == UsageEvents.Event.SCREEN_NON_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_SHOWN) {
                        // Phone locked or display turned off: commit active app session
                        if (currentForegroundPkg != null && isScreenInteractive) {
                            long duration = time - Math.max(currentSessionStart, startOfDay);
                            if (duration > 0 && duration < 12 * 3600 * 1000L) {
                                long current = foregroundTimeMap.containsKey(currentForegroundPkg) ? foregroundTimeMap.get(currentForegroundPkg) : 0L;
                                foregroundTimeMap.put(currentForegroundPkg, current + duration);
                            }
                        }
                        lastKnownPkg = currentForegroundPkg;
                        currentForegroundPkg = null;
                        isScreenInteractive = false;
                    } else if (type == UsageEvents.Event.SCREEN_INTERACTIVE || type == UsageEvents.Event.KEYGUARD_HIDDEN) {
                        isScreenInteractive = true;
                        currentSessionStart = time;
                        // Restore last known top app upon unlocking
                        if (lastKnownPkg != null && !lastKnownPkg.isEmpty()) {
                            currentForegroundPkg = lastKnownPkg;
                        }
                    } else if (type == UsageEvents.Event.ACTIVITY_RESUMED || type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        isScreenInteractive = true;
                        if (currentForegroundPkg != null && !currentForegroundPkg.equals(pkg)) {
                            // User switched to a different application
                            long duration = time - Math.max(currentSessionStart, startOfDay);
                            if (duration > 0 && duration < 12 * 3600 * 1000L) {
                                long current = foregroundTimeMap.containsKey(currentForegroundPkg) ? foregroundTimeMap.get(currentForegroundPkg) : 0L;
                                foregroundTimeMap.put(currentForegroundPkg, current + duration);
                            }
                            currentForegroundPkg = pkg;
                            lastKnownPkg = pkg;
                            currentSessionStart = time;
                        } else if (currentForegroundPkg == null) {
                            currentForegroundPkg = pkg;
                            lastKnownPkg = pkg;
                            currentSessionStart = time;
                        }
                    } else if (type == UsageEvents.Event.ACTIVITY_PAUSED || type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                        if (pkg != null && pkg.equals(currentForegroundPkg)) {
                            long duration = time - Math.max(currentSessionStart, startOfDay);
                            if (duration > 0 && duration < 12 * 3600 * 1000L) {
                                long current = foregroundTimeMap.containsKey(currentForegroundPkg) ? foregroundTimeMap.get(currentForegroundPkg) : 0L;
                                foregroundTimeMap.put(currentForegroundPkg, current + duration);
                            }
                            currentForegroundPkg = null;
                        }
                    }
                }

                // If an app is active in foreground right now, add its elapsed running time
                if (currentForegroundPkg != null && isScreenInteractive) {
                    long duration = now - Math.max(currentSessionStart, startOfDay);
                    if (duration > 0 && duration < 4 * 3600 * 1000L) {
                        long current = foregroundTimeMap.containsKey(currentForegroundPkg) ? foregroundTimeMap.get(currentForegroundPkg) : 0L;
                        foregroundTimeMap.put(currentForegroundPkg, current + duration);
                    }
                }
            } catch (Throwable e) {
                e.printStackTrace();
            }

            // Fallback 1: If UsageEvents was empty or restricted, fallback to queryAndAggregateUsageStats
            if (foregroundTimeMap.isEmpty()) {
                try {
                    Map<String, UsageStats> aggregated = usageStatsManager.queryAndAggregateUsageStats(startOfDay, now);
                    if (aggregated != null) {
                        for (Map.Entry<String, UsageStats> entry : aggregated.entrySet()) {
                            UsageStats u = entry.getValue();
                            if (u != null && (u.getLastTimeUsed() >= startOfDay || u.getLastTimeStamp() >= startOfDay)) {
                                long fg = u.getTotalTimeInForeground();
                                if (fg > 0) {
                                    foregroundTimeMap.put(entry.getKey(), fg);
                                }
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }

            // Fallback 2: Rolling 24-hour window
            if (foregroundTimeMap.isEmpty()) {
                long rolling24h = Math.max(0L, now - 86400000L);
                try {
                    Map<String, UsageStats> agg24 = usageStatsManager.queryAndAggregateUsageStats(rolling24h, now);
                    if (agg24 != null) {
                        for (Map.Entry<String, UsageStats> entry : agg24.entrySet()) {
                            UsageStats u = entry.getValue();
                            if (u != null && u.getTotalTimeInForeground() > 0) {
                                foregroundTimeMap.put(entry.getKey(), u.getTotalTimeInForeground());
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            }

            if (foregroundTimeMap.isEmpty()) {
                return "[]";
            }

            // Sort apps by total foreground usage descending
            List<Map.Entry<String, Long>> sortedEntries = new ArrayList<>(foregroundTimeMap.entrySet());
            Collections.sort(sortedEntries, (a, b) -> Long.compare(b.getValue(), a.getValue()));

            // Load saved daily app limits
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            String limitsJsonStr = prefs.getString("productometer_app_limits_json", "{}");
            JSONObject limitsObj = new JSONObject(limitsJsonStr);

            JSONArray jsonArray = new JSONArray();
            int iconRank = 0;

            for (Map.Entry<String, Long> entry : sortedEntries) {
                String pkgName = entry.getKey();
                long totalForegroundMs = entry.getValue();

                // Skip system internal daemons, default launcher, and keyboards
                // Include all apps with at least 1 second of usage
                if (totalForegroundMs < 500L) continue;
                if (pkgName.equals("com.android.systemui") || pkgName.equals("android")) continue;
                if (launcherPackages.contains(pkgName)) continue;
                if (pkgName.contains("inputmethod")) continue;

                String appLabel = getFriendlyAppName(pm, pkgName);
                String iconBase64 = (iconRank < 20) ? getAppIconBase64(pm, pkgName) : null;
                iconRank++;

                boolean isGame = isGameApp(pm, pkgName, appLabel);
                boolean isCompulsory = isCompulsoryApp(pm, pkgName, appLabel, isGame);

                // Determine limit: compulsory apps (FB, IG, Games) strictly enforce 30m default, max 60m
                int limitMinutes = 0;
                if (limitsObj.has(pkgName)) {
                    limitMinutes = limitsObj.optInt(pkgName, 0);
                }
                // Compulsory overrides removed - limits are fully flexible and optional

                int usedMinutes = Math.round(totalForegroundMs / 60000f);
                boolean isFrozen = false;
                boolean isGrace = false;
                int graceRemaining = 0;
                boolean isUnchangeable = false;

                if (limitMinutes > 0) {
                    if (usedMinutes >= limitMinutes + 10) {
                        isFrozen = true;
                        isUnchangeable = true;
                    } else if (usedMinutes >= limitMinutes) {
                        isGrace = true;
                        graceRemaining = (limitMinutes + 10) - usedMinutes;
                        isUnchangeable = true;
                    }
                }

                JSONObject obj = new JSONObject();
                obj.put("packageName", pkgName);
                obj.put("appName", appLabel);
                obj.put("totalSeconds", totalForegroundMs / 1000L);
                obj.put("minutes", usedMinutes);
                obj.put("isGame", isGame);
                obj.put("isCompulsory", false);
                obj.put("limitMinutes", limitMinutes);
                obj.put("isFrozen", isFrozen);
                obj.put("isGrace", isGrace);
                obj.put("graceRemaining", graceRemaining);
                obj.put("isUnchangeable", isUnchangeable);
                if (iconBase64 != null) {
                    obj.put("iconBase64", iconBase64);
                }

                boolean isYT = isYouTubeApp(pkgName);
                boolean isMeta = isMetaApp(pkgName, appLabel);

                String cat;
                if (isYT) {
                    cat = "youtube";
                    String ytMode = prefs.getString(ShortsReelsBlockerService.KEY_YOUTUBE_MODE, ShortsReelsBlockerService.MODE_BLOCK_SHORTS);
                    obj.put("youtubeMode", ytMode);
                } else if (isMeta) {
                    cat = "meta";
                } else {
                    cat = "others";
                }
                obj.put("category", cat);
                obj.put("isYouTube", isYT);
                obj.put("isMeta", isMeta);

                jsonArray.put(obj);
            }

            return jsonArray.toString();
        } catch (Throwable e) {
            e.printStackTrace();
            return "[]";
        }
    }

    @JavascriptInterface
    public boolean setAppDailyLimit(String packageName, int limitMinutes) {
        try {
            long usedMs = getAppTodayForegroundMs(context, packageName);
            int usedMinutes = Math.round(usedMs / 60000f);

            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            String currentLimitsJson = prefs.getString("productometer_app_limits_json", "{}");
            JSONObject limitsObj = new JSONObject(currentLimitsJson);

            PackageManager pm = context.getPackageManager();
            String appLabel = getFriendlyAppName(pm, packageName);
            boolean isGame = isGameApp(pm, packageName, appLabel);
            boolean isCompulsory = isCompulsoryApp(pm, packageName, appLabel, isGame);

            int currentLimit = limitsObj.optInt(packageName, 0);

            // Strict immutability rule: Cannot change or increase if in grace period or frozen!
            if (currentLimit > 0 && usedMinutes >= currentLimit) {
                return false;
            }

            if (limitMinutes > 0) {
                limitsObj.put(packageName, limitMinutes);
            } else {
                limitsObj.remove(packageName);
            }

            prefs.edit().putString("productometer_app_limits_json", limitsObj.toString()).apply();
            return true;
        } catch (Exception e) {
            e.printStackTrace();
            return false;
        }
    }

    /**
     * Gets all configured app daily limits as a JSON map string.
     */
    @JavascriptInterface
    public String getAppDailyLimits() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getString("productometer_app_limits_json", "{}");
        } catch (Exception e) {
            return "{}";
        }
    }

    /**
     * Synchronizes user's blocked applications list into SharedPreferences for ShortsReelsBlockerService.
     */
    @JavascriptInterface
    public void syncBlockedApps(String jsonArrayStr) {
        try {
            JSONArray arr = new JSONArray(jsonArrayStr);
            Set<String> set = new HashSet<>();
            for (int i = 0; i < arr.length(); i++) {
                set.add(arr.getString(i));
            }
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putStringSet("blocked_packages_set", set).apply();
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    @JavascriptInterface
    public String getInstalledApps() {
        try {
            PackageManager pm = context.getPackageManager();
            Intent intent = new Intent(Intent.ACTION_MAIN, null);
            intent.addCategory(Intent.CATEGORY_LAUNCHER);

            List<ResolveInfo> activities = pm.queryIntentActivities(intent, 0);
            JSONArray jsonArray = new JSONArray();

            for (ResolveInfo ri : activities) {
                String pkg = ri.activityInfo.packageName;
                if (pkg.equals(context.getPackageName())) continue;

                String label = ri.loadLabel(pm).toString();
                if (label == null || label.isEmpty() || label.equals(pkg)) {
                    label = getFriendlyAppName(pm, pkg);
                }

                JSONObject obj = new JSONObject();
                obj.put("packageName", pkg);
                obj.put("appName", label);
                jsonArray.put(obj);
            }

            return jsonArray.toString();
        } catch (Exception e) {
            e.printStackTrace();
            return "[]";
        }
    }

    /**
     * Schedules a hardware alarm via Android AlarmManager that rings even if app is closed.
     */
    @JavascriptInterface
    public void scheduleTaskAlarm(String taskId, String title, String timeStr, long triggerEpochMillis) {
        try {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            Intent intent = new Intent(context, AlarmReceiver.class);
            intent.putExtra("task_id", taskId != null ? taskId : ("task_" + System.currentTimeMillis()));
            intent.putExtra("task_title", title != null ? title : "Scheduled Objective");
            intent.putExtra("task_time", timeStr);

            int requestCode = taskId != null ? taskId.hashCode() : (int) System.currentTimeMillis();
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    context,
                    requestCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
            );

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        if (alarmManager.canScheduleExactAlarms()) {
                            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerEpochMillis, pendingIntent);
                        } else {
                            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerEpochMillis, pendingIntent);
                        }
                    } else {
                        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerEpochMillis, pendingIntent);
                    }
                } catch (SecurityException se) {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerEpochMillis, pendingIntent);
                }
            } else {
                alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerEpochMillis, pendingIntent);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    /**
     * Alias for scheduleTaskAlarm to match native-bridge API.
     */
    @JavascriptInterface
    public void scheduleAlarm(String taskId, String title, String timeStr, long triggerEpochMillis) {
        scheduleTaskAlarm(taskId, title, timeStr, triggerEpochMillis);
    }

    /**
     * Cancels an existing hardware alarm when a user deletes or completes a task.
     */
    @JavascriptInterface
    public void cancelTaskAlarm(String taskId) {
        try {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null || taskId == null) return;

            Intent intent = new Intent(context, AlarmReceiver.class);
            int requestCode = taskId.hashCode();
            PendingIntent pendingIntent = PendingIntent.getBroadcast(
                    context,
                    requestCode,
                    intent,
                    PendingIntent.FLAG_NO_CREATE | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
            );

            if (pendingIntent != null) {
                alarmManager.cancel(pendingIntent);
                pendingIntent.cancel();
            }
        } catch (Exception ignored) {}
    }

    /**
     * Alias for cancelTaskAlarm to match native-bridge API.
     */
    @JavascriptInterface
    public void cancelAlarm(String taskId) {
        cancelTaskAlarm(taskId);
    }

    /**
     * Launches the foreground FocusService ticker.
     */
    @JavascriptInterface
    public void startFocusSession(String title, long durationSeconds) {
        try {
            ShortsReelsBlockerService.isFocusSessionOngoing = true;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, true)
                    .putString("focus_session_title", title != null ? title : "Focus Session")
                    .putLong("focus_session_end_time", System.currentTimeMillis() + (durationSeconds * 1000L))
                    .apply();

            Intent serviceIntent = new Intent(context, FocusService.class);
            serviceIntent.putExtra("task_title", title);
            serviceIntent.putExtra("duration_seconds", durationSeconds);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    /**
     * Terminates the foreground countdown service and notifies guardian blocker.
     */
    @JavascriptInterface
    public void stopFocusSession() {
        try {
            ShortsReelsBlockerService.isFocusSessionOngoing = false;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false)
                    .remove("focus_session_end_time")
                    .apply();

            Intent serviceIntent = new Intent(context, FocusService.class);
            context.stopService(serviceIntent);

            android.app.NotificationManager nm = (android.app.NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(2001);
            }
        } catch (Exception ignored) {}
    }

    /**
     * Pauses the active focus session timer and temporarily disables distraction blocking.
     */
    @JavascriptInterface
    public void pauseFocusSession() {
        try {
            ShortsReelsBlockerService.isFocusSessionOngoing = false;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false).apply();

            Intent serviceIntent = new Intent(context, FocusService.class);
            serviceIntent.setAction(FocusService.ACTION_PAUSE);
            context.startService(serviceIntent);
        } catch (Exception e) {}
    }

    /**
     * Puts active focus session on break: temporarily pauses distraction blocking and counts down break.
     */
    @JavascriptInterface
    public void setFocusSessionBreak(long breakSeconds) {
        try {
            ShortsReelsBlockerService.isFocusSessionOngoing = false;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false).apply();

            Intent serviceIntent = new Intent(context, FocusService.class);
            serviceIntent.setAction(FocusService.ACTION_BREAK);
            serviceIntent.putExtra("break_seconds", breakSeconds);
            context.startService(serviceIntent);
        } catch (Exception e) {}
    }

    /**
     * Resumes the active focus session timer and re-enables distraction blocking.
     */
    @JavascriptInterface
    public void resumeFocusSession(String title, long durationSeconds) {
        try {
            ShortsReelsBlockerService.isFocusSessionOngoing = true;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, true)
                    .putString("focus_session_title", title != null ? title : "Focus Session")
                    .putLong("focus_session_end_time", System.currentTimeMillis() + (durationSeconds * 1000L))
                    .apply();

            Intent serviceIntent = new Intent(context, FocusService.class);
            serviceIntent.setAction(FocusService.ACTION_RESUME);
            serviceIntent.putExtra("task_title", title);
            serviceIntent.putExtra("duration_seconds", durationSeconds);
            context.startService(serviceIntent);
        } catch (Exception e) {}
    }

    /**
     * Sets Bedtime Mode schedule in SharedPreferences.
     */
    @JavascriptInterface
    public void setBedtimeSchedule(boolean enabled, String startStr, String endStr) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean("productometer_bedtime_enabled", enabled)
                    .putString("productometer_bedtime_start", startStr != null ? startStr : "22:30")
                    .putString("productometer_bedtime_end", endStr != null ? endStr : "06:30")
                    .apply();

            if (enabled) {
                AlarmReceiver.scheduleBedtimeStartReminderAlarm(context);
                AlarmReceiver.scheduleNextMorningWakeupAlarm(context);
            }
        } catch (Exception e) {}
    }

    @JavascriptInterface
    public void scheduleSmartWakeupAlarm(String wakeTimeStr, long triggerEpochMillis) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean("productometer_smart_alarm_enabled", true)
                    .putString("productometer_bedtime_end", wakeTimeStr != null ? wakeTimeStr : "06:30")
                    .remove("wakeup_alarm_skipped_date")
                    .remove("wakeup_mission_completed_date")
                    .apply();
            AlarmReceiver.scheduleSmartWakeupAlarm(context, wakeTimeStr, triggerEpochMillis);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    @JavascriptInterface
    public void scheduleSmartWakeupAlarm(String wakeTimeStr) {
        scheduleSmartWakeupAlarm(wakeTimeStr, 0L);
    }

    @JavascriptInterface
    public void skipUpcomingAlarm(String dateStr) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putString("wakeup_alarm_skipped_date", dateStr)
                    .apply();
            AlarmReceiver.scheduleNextMorningWakeupAlarm(context);
        } catch (Exception e) {}
    }

    @JavascriptInterface
    public boolean triggerWakeupAlarmNow() {
        try {
            AlarmReceiver.ensureAlarmChannel(context);
            AlarmReceiver.wakeScreen(context, 30000L);
            AlarmReceiver.playAlarmSiren(context);

            Intent alarmIntent = new Intent(context, AlarmActivity.class);
            alarmIntent.putExtra("grace_mins", 15);
            alarmIntent.putExtra("is_re_ring", false);
            alarmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            context.startActivity(alarmIntent);
            return true;
        } catch (Exception e) {
            e.printStackTrace();
            return false;
        }
    }

    @JavascriptInterface
    public void cancelSmartWakeupAlarm() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean("productometer_smart_alarm_enabled", false)
                    .putBoolean("wakeup_step_mission_active", false)
                    .apply();

            AlarmReceiver.stopAlarm();
            WakeupStepTrackerService.stopService(context);

            android.app.AlarmManager alarmManager = (android.app.AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                Intent intent = new Intent(context, AlarmReceiver.class);
                intent.putExtra("task_id", "wakeup_smart_alarm");
                android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(
                        context,
                        12345,
                        intent,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? android.app.PendingIntent.FLAG_IMMUTABLE : 0)
                );
                alarmManager.cancel(pi);

                Intent stepIntent = new Intent(context, AlarmReceiver.class);
                stepIntent.putExtra("task_id", "wakeup_smart_alarm_step_check");
                stepIntent.putExtra("is_step_check", true);
                android.app.PendingIntent stepPi = android.app.PendingIntent.getBroadcast(
                        context,
                        998877,
                        stepIntent,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? android.app.PendingIntent.FLAG_IMMUTABLE : 0)
                );
                alarmManager.cancel(stepPi);
            }
        } catch (Exception e) {}
    }

    @JavascriptInterface
    public String getWakeupMissionStatus() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean active = prefs.getBoolean("wakeup_step_mission_active", false);
            long deadline = prefs.getLong("wakeup_step_mission_deadline", 0L);
            int targetSteps = prefs.getInt("wakeup_target_steps", 50);
            int stepsCovered = Math.max(prefs.getInt("wakeup_current_steps", 0), MainActivity.liveStepCount);
            long remainingMs = Math.max(0L, deadline - System.currentTimeMillis());

            JSONObject obj = new JSONObject();
            obj.put("active", active && remainingMs > 0);
            obj.put("targetSteps", targetSteps);
            obj.put("currentSteps", stepsCovered);
            obj.put("remainingSeconds", (int) (remainingMs / 1000L));
            obj.put("isCompleted", stepsCovered >= targetSteps);
            return obj.toString();
        } catch (Exception e) {
            return "{\"active\":false,\"targetSteps\":50,\"currentSteps\":0,\"remainingSeconds\":0,\"isCompleted\":false}";
        }
    }

    @JavascriptInterface
    public void completeWakeupStepMission() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            Calendar c = Calendar.getInstance();
            String todayDateStr = String.format("%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
            prefs.edit()
                    .putBoolean("wakeup_step_mission_active", false)
                    .putString("wakeup_mission_completed_date", todayDateStr)
                    .apply();

            android.app.AlarmManager alarmManager = (android.app.AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                Intent intent = new Intent(context, AlarmReceiver.class);
                android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(
                        context,
                        998877,
                        intent,
                        android.app.PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? android.app.PendingIntent.FLAG_IMMUTABLE : 0)
                );
                alarmManager.cancel(pi);
            }
        } catch (Exception e) {}
    }

    /**
     * Gets Bedtime Mode schedule from SharedPreferences as JSON.
     */
    @JavascriptInterface
    public String getBedtimeSchedule() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            boolean enabled = prefs.getBoolean("productometer_bedtime_enabled", true);
            String startStr = prefs.getString("productometer_bedtime_start", "22:30");
            String endStr = prefs.getString("productometer_bedtime_end", "06:30");

            JSONObject obj = new JSONObject();
            obj.put("enabled", enabled);
            obj.put("start", startStr);
            obj.put("end", endStr);
            return obj.toString();
        } catch (Exception e) {
            return "{\"enabled\":true,\"start\":\"22:30\",\"end\":\"06:30\"}";
        }
    }

    /**
     * Gets total minutes accumulated on distracting apps tonight during bedtime.
     */
    @JavascriptInterface
    public int getBedtimeDistractionMinutes() {
        try {
            long ms = ShortsReelsBlockerService.getBedtimeDistractionTimeMs(context);
            return (int) (ms / 60000L);
        } catch (Exception e) {
            return 0;
        }
    }

    @JavascriptInterface
    public int getBedtimeDistractionSeconds() {
        try {
            long ms = ShortsReelsBlockerService.getBedtimeDistractionTimeMs(context);
            return (int) (ms / 1000L);
        } catch (Exception e) {
            return 0;
        }
    }

    @JavascriptInterface
    public String getBedtimeDistractionStatus() {
        try {
            long ms = ShortsReelsBlockerService.getBedtimeDistractionTimeMs(context);
            int totalSecs = (int) (ms / 1000L);
            int totalMins = (int) (ms / 60000L);
            boolean isBedtime = ShortsReelsBlockerService.isBedtimeActiveNow(context);
            long passUntil = ShortsReelsBlockerService.bedtimeEmergencyPassUntilTimestamp;
            int passRemainingSecs = (int) Math.max(0, (passUntil - System.currentTimeMillis()) / 1000L);

            JSONObject obj = new JSONObject();
            obj.put("isBedtimeActive", isBedtime);
            obj.put("distractionSeconds", totalSecs);
            obj.put("distractionMinutes", totalMins);
            obj.put("capMinutes", 15);
            obj.put("capSeconds", 900);
            obj.put("isCapExceeded", totalSecs >= 900);
            obj.put("emergencyPassActive", passRemainingSecs > 0);
            obj.put("emergencyPassRemainingSeconds", passRemainingSecs);
            return obj.toString();
        } catch (Exception e) {
            return "{\"isBedtimeActive\":false,\"distractionSeconds\":0,\"distractionMinutes\":0,\"capMinutes\":15,\"capSeconds\":900,\"isCapExceeded\":false,\"emergencyPassActive\":false,\"emergencyPassRemainingSeconds\":0}";
        }
    }

    /**
     * Grants a 2-minute emergency pass during bedtime.
     */
    @JavascriptInterface
    public void grantBedtimeEmergencyPass(int minutes) {
        ShortsReelsBlockerService.bedtimeEmergencyPassUntilTimestamp = System.currentTimeMillis() + (minutes * 60000L);
    }

    /**
     * Checks if the Productometer Accessibility Service (Doomscroll Guardian) is active.
     */
    @JavascriptInterface
    public boolean isAccessibilityServiceEnabled() {
        if (ShortsReelsBlockerService.isServiceRunning) return true;
        try {
            int accessibilityEnabled = Settings.Secure.getInt(
                    context.getContentResolver(),
                    Settings.Secure.ACCESSIBILITY_ENABLED
            );
            if (accessibilityEnabled == 1) {
                String services = Settings.Secure.getString(
                        context.getContentResolver(),
                        Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
                );
                if (services != null && services.contains(context.getPackageName())) {
                    return true;
                }
            }
        } catch (Exception ignored) {}
        return false;
    }

    /**
     * Opens Android Accessibility Settings page directly so user can enable Doomscroll Guardian.
     */
    @JavascriptInterface
    public void openAccessibilitySettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    /**
     * Sets Shorts blocking rule preference.
     */
    @JavascriptInterface
    public void setYouTubeMode(String mode) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            String cleanMode = ShortsReelsBlockerService.MODE_LECTURE_ONLY.equals(mode) ?
                    ShortsReelsBlockerService.MODE_LECTURE_ONLY : ShortsReelsBlockerService.MODE_BLOCK_SHORTS;
            prefs.edit().putString(ShortsReelsBlockerService.KEY_YOUTUBE_MODE, cleanMode).apply();
            showToast("YouTube mode: " + (ShortsReelsBlockerService.MODE_LECTURE_ONLY.equals(cleanMode) ? "Lecture Only ('Class')" : "Block Shorts"));
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    @JavascriptInterface
    public String getYouTubeMode() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getString(ShortsReelsBlockerService.KEY_YOUTUBE_MODE, ShortsReelsBlockerService.MODE_BLOCK_SHORTS);
        } catch (Exception e) {
            return ShortsReelsBlockerService.MODE_BLOCK_SHORTS;
        }
    }

    @JavascriptInterface
    public void setShortsBlockerEnabled(boolean enabled) {
        SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(ShortsReelsBlockerService.KEY_SHORTS_ENABLED, enabled).apply();
    }

    /**
     * Sets Reels blocking rule preference.
     */
    @JavascriptInterface
    public void setReelsBlockerEnabled(boolean enabled) {
        SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(ShortsReelsBlockerService.KEY_REELS_ENABLED, enabled).apply();
    }

    @JavascriptInterface
    public boolean isShortsBlockerEnabled() {
        SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(ShortsReelsBlockerService.KEY_SHORTS_ENABLED, true);
    }

    @JavascriptInterface
    public boolean isReelsBlockerEnabled() {
        SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(ShortsReelsBlockerService.KEY_REELS_ENABLED, true);
    }

    /**
     * Opens Application Details Settings in Android (App Info page).
     * On Android 13/14, this is where users tap the top-right 3-dots (⋮) -> "Allow restricted settings"
     * to unlock Accessibility and other advanced system features for sideloaded APKs.
     */
    @JavascriptInterface
    public void openAppDetailsSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", context.getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
        } catch (Exception e) {
            showToast("Open phone Settings -> Apps -> Productometer to unlock restricted settings");
        }
    }

    /**
     * Checks if Display Over Other Apps (Overlay) permission is granted.
     */
    @JavascriptInterface
    public boolean hasOverlayPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return Settings.canDrawOverlays(context);
        }
        return true;
    }

    /**
     * Opens Display Over Other Apps permission settings screen.
     */
    @JavascriptInterface
    public void openOverlaySettings() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            }
        } catch (Exception e) {
            showToast("Please allow Display over other apps in Settings");
        }
    }

    /**
     * Master Switch: Enable or disable The Distraction Blocker manually.
     */
    @JavascriptInterface
    public void setDistractionBlockerMasterEnabled(boolean enabled) {
        try {
            ShortsReelsBlockerService.isMasterBlockerEnabled = enabled;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putBoolean(ShortsReelsBlockerService.KEY_MASTER_ENABLED, enabled)
                    .apply();

            if (!enabled) {
                boolean focusActive = prefs.getBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false);
                long focusEndTime = prefs.getLong("focus_session_end_time", 0L);
                if (!focusActive || System.currentTimeMillis() >= focusEndTime) {
                    stopFocusSession();
                }
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    /**
     * Queries whether The Distraction Blocker Master Switch is currently enabled.
     */
    @JavascriptInterface
    public boolean isDistractionBlockerMasterEnabled() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getBoolean(ShortsReelsBlockerService.KEY_MASTER_ENABLED, false);
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Queries whether a focus session is currently ongoing.
     */
    @JavascriptInterface
    public boolean isFocusSessionOngoing() {
        try {
            if (ShortsReelsBlockerService.isFocusSessionOngoing) return true;
            SharedPreferences prefs = context.getSharedPreferences(ShortsReelsBlockerService.PREFS_NAME, Context.MODE_PRIVATE);
            return prefs.getBoolean(ShortsReelsBlockerService.KEY_FOCUS_ACTIVE, false);
        } catch (Exception e) {
            return false;
        }
    }

    private void dispatchVoiceResult(final String text, final boolean isFinal) {
        mainHandler.post(() -> {
            if (attachedWebView == null) return;
            try {
                String safeText = JSONObject.quote(text != null ? text : "");
                attachedWebView.evaluateJavascript(
                        "if(window.__onProductoVoiceResult){window.__onProductoVoiceResult(" + safeText + "," + isFinal + ");}",
                        null
                );
            } catch (Exception ignored) {}
        });
    }

    private void dispatchVoiceError(final String message) {
        mainHandler.post(() -> {
            if (attachedWebView == null) return;
            try {
                String safeMsg = JSONObject.quote(message != null ? message : "Voice input error");
                attachedWebView.evaluateJavascript(
                        "if(window.__onProductoVoiceError){window.__onProductoVoiceError(" + safeMsg + ");}",
                        null
                );
            } catch (Exception ignored) {}
        });
    }

    @JavascriptInterface
    public boolean startVoiceListening() {
        if (ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            dispatchVoiceError("Microphone permission required. Allow it in App Settings.");
            return false;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            dispatchVoiceError("Speech recognition unavailable on this device.");
            return false;
        }
        mainHandler.post(() -> {
            try {
                if (speechRecognizer != null) {
                    speechRecognizer.cancel();
                    speechRecognizer.destroy();
                    speechRecognizer = null;
                }
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(context);
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onEvent(int eventType, Bundle params) {}

                    @Override
                    public void onError(int error) {
                        String msg;
                        switch (error) {
                            case SpeechRecognizer.ERROR_NO_MATCH:
                            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                                msg = "Didn't catch that. Tap mic to try again.";
                                break;
                            case SpeechRecognizer.ERROR_NETWORK:
                            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                                msg = "Network needed for speech recognition.";
                                break;
                            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                                msg = "Microphone permission required.";
                                break;
                            default:
                                msg = "Tap mic to try speaking again.";
                                break;
                        }
                        dispatchVoiceError(msg);
                    }

                    @Override
                    public void onResults(Bundle results) {
                        ArrayList<String> matches = results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                        String best = (matches != null && !matches.isEmpty()) ? matches.get(0) : "";
                        dispatchVoiceResult(best, true);
                    }

                    @Override
                    public void onPartialResults(Bundle partialResults) {
                        ArrayList<String> matches = partialResults != null ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                        if (matches != null && !matches.isEmpty()) {
                            dispatchVoiceResult(matches.get(0), false);
                        }
                    }
                });

                Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault());
                intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
                speechRecognizer.startListening(intent);
            } catch (Exception e) {
                dispatchVoiceError("Could not start voice listener.");
            }
        });
        return true;
    }

    @JavascriptInterface
    public void stopVoiceListening() {
        mainHandler.post(() -> {
            try {
                if (speechRecognizer != null) {
                    speechRecognizer.stopListening();
                    speechRecognizer.cancel();
                }
            } catch (Exception ignored) {}
        });
    }

    private void dispatchTtsDone() {
        mainHandler.post(() -> {
            if (attachedWebView == null) return;
            try {
                attachedWebView.evaluateJavascript(
                        "if(window.__onProductoTtsDone){window.__onProductoTtsDone();}",
                        null
                );
            } catch (Exception ignored) {}
        });
    }

    private void pickBestMaleVoice(TextToSpeech tts) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP && tts.getVoices() != null) {
                Voice preferred = null;
                for (Voice v : tts.getVoices()) {
                    if (v == null || v.getLocale() == null) continue;
                    String lang = v.getLocale().getLanguage();
                    if (!"en".equalsIgnoreCase(lang)) continue;
                    String name = v.getName() != null ? v.getName().toLowerCase() : "";
                    boolean looksMale = name.contains("male") || name.contains("-iom-") || name.contains("-iob-")
                            || name.contains("-tpd-") || name.contains("-sfg-") || name.contains("-rjs-")
                            || name.contains("en-us-x-iol") || name.contains("en-in-x-ene")
                            || name.contains("en-gb-x-rjs") || name.contains("#male");
                    if (looksMale && !v.isNetworkConnectionRequired()) {
                        preferred = v;
                        break;
                    } else if (looksMale && preferred == null) {
                        preferred = v;
                    }
                }
                if (preferred != null) {
                    tts.setVoice(preferred);
                }
            }
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void speakText(final String text) {
        if (text == null || text.trim().isEmpty()) {
            dispatchTtsDone();
            return;
        }
        mainHandler.post(() -> {
            try {
                if (textToSpeech == null) {
                    pendingTtsText = text;
                    textToSpeech = new TextToSpeech(context, status -> {
                        if (status == TextToSpeech.SUCCESS) {
                            ttsReady = true;
                            try {
                                textToSpeech.setLanguage(Locale.US);
                                pickBestMaleVoice(textToSpeech);
                                textToSpeech.setPitch(0.88f);
                                textToSpeech.setSpeechRate(1.0f);
                                textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                                    @Override public void onStart(String utteranceId) {}
                                    @Override public void onDone(String utteranceId) { dispatchTtsDone(); }
                                    @Override public void onError(String utteranceId) { dispatchTtsDone(); }
                                });
                            } catch (Exception ignored) {}
                            if (pendingTtsText != null) {
                                String toSpeak = pendingTtsText;
                                pendingTtsText = null;
                                textToSpeech.speak(toSpeak, TextToSpeech.QUEUE_FLUSH, null, "producto_tts");
                            }
                        } else {
                            dispatchTtsDone();
                        }
                    });
                } else if (ttsReady) {
                    textToSpeech.speak(text, TextToSpeech.QUEUE_FLUSH, null, "producto_tts");
                } else {
                    pendingTtsText = text;
                }
            } catch (Exception e) {
                dispatchTtsDone();
            }
        });
    }

    @JavascriptInterface
    public void stopSpeaking() {
        mainHandler.post(() -> {
            try {
                pendingTtsText = null;
                if (textToSpeech != null) {
                    textToSpeech.stop();
                }
            } catch (Exception ignored) {}
        });
    }

    public void cleanupVoice() {
        mainHandler.post(() -> {
            try {
                if (speechRecognizer != null) {
                    speechRecognizer.cancel();
                    speechRecognizer.destroy();
                    speechRecognizer = null;
                }
                if (textToSpeech != null) {
                    textToSpeech.stop();
                    textToSpeech.shutdown();
                    textToSpeech = null;
                }
                ttsReady = false;
                attachedWebView = null;
            } catch (Exception ignored) {}
        });
    }

    /**
     * Updates the native Home Screen Widget text, health status badge, and tap defaults.
     */
    @JavascriptInterface
    public void updateWidgetData(String nextTask, String meta, String healthStatus) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ProductoWidgetProvider.PREFS_WIDGET, Context.MODE_PRIVATE);
            prefs.edit()
                    .putString(ProductoWidgetProvider.KEY_NEXT_TASK, nextTask != null && !nextTask.isEmpty() ? nextTask : "Plan your day with Producto AI")
                    .putString(ProductoWidgetProvider.KEY_META, meta != null ? meta : "Sleep: --  ·  Tap below to begin")
                    .putString(ProductoWidgetProvider.KEY_HEALTH_STATUS, healthStatus != null ? healthStatus : "PENDING")
                    .apply();
            ProductoWidgetProvider.updateAllWidgets(context);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public void setWidgetDefaultTarget(String target) {
        try {
            String clean = "tiles".equalsIgnoreCase(target) ? "tiles" : "ai";
            SharedPreferences prefs = context.getSharedPreferences(ProductoWidgetProvider.PREFS_WIDGET, Context.MODE_PRIVATE);
            prefs.edit().putString(ProductoWidgetProvider.KEY_DEFAULT_TARGET, clean).apply();
            ProductoWidgetProvider.updateAllWidgets(context);
        } catch (Exception ignored) {}
    }

    @JavascriptInterface
    public String getWidgetDefaultTarget() {
        try {
            SharedPreferences prefs = context.getSharedPreferences(ProductoWidgetProvider.PREFS_WIDGET, Context.MODE_PRIVATE);
            return prefs.getString(ProductoWidgetProvider.KEY_DEFAULT_TARGET, "ai");
        } catch (Exception e) {
            return "ai";
        }
    }
}
