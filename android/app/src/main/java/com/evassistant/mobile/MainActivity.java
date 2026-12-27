package com.evassistant.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.*;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.webkit.*;
import android.graphics.Color;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.util.*;

/** Thin, secure WebView shell with crash diagnostics, ElevenLabs + VoiceClarity TTS, optional bundled dev assets, and explicit Android bridges. */
public final class MainActivity extends Activity {
    private static final int AUDIO_REQUEST=41, WAKE_REQUEST=42, FILE_REQUEST=43, CONTACT_REQUEST=44, MIC_ONLY_REQUEST=45;
    private static final String CRASH_PREFS="ev_crash_log", KEY_LAST_CRASH="last_crash", BUNDLED_ASSET_DIR="ev-frontend";
    private WebView webView; private View loadStatus; private TextView loadMessage; private Button loadRetry; private AdvancedIntelligenceBridge advancedBridge; private DeviceControlClient deviceControlClient; private PermissionRequest pendingPermissionRequest; private ValueCallback<Uri[]> fileCallback;
    private TextToSpeech appTts; private boolean appTtsReady; private boolean appTtsSpeaking; private String pendingAppSpeech; private volatile String finalAppUtteranceId;
    private volatile String ttsSessionToken = "";
    private AudioManager appAudioManager; private AudioFocusRequest appFocusRequest; private boolean appHasAudioFocus;
    private final AudioManager.OnAudioFocusChangeListener appFocusListener=focusChange->{if(focusChange==AudioManager.AUDIOFOCUS_LOSS||focusChange==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)stopAppTts();};
    private final Handler deviceHeartbeatHandler=new Handler(Looper.getMainLooper());
    private long lastDeviceStatusAt;
    private final Runnable deviceHeartbeat=new Runnable(){@Override public void run(){if(deviceControlClient==null)return;deviceControlClient.pollCommand();long now=SystemClock.elapsedRealtime();if(now-lastDeviceStatusAt>=60_000L){lastDeviceStatusAt=now;deviceControlClient.refreshStatus();}deviceHeartbeatHandler.postDelayed(this,1_500L);}};
    private String pendingShareJson; private String pendingDeepLink;
    private final BroadcastReceiver wakeReceiver=new BroadcastReceiver(){ public void onReceive(Context c,Intent i){
        if(i==null) return;
        String action=i.getAction();
        if(ScreenCaptureService.ACTION_STATE.equals(action)){
            boolean active=i.getBooleanExtra(ScreenCaptureService.EXTRA_ACTIVE,false);
            if(advancedBridge!=null)advancedBridge.screenResult(active);
            if(deviceControlClient!=null)deviceControlClient.refreshStatus();
            return;
        }
        if(WakeWordService.ACTION_OWNER_VOICE_STATUS.equals(action)){String profileJson=i.getStringExtra(WakeWordService.EXTRA_PROFILE_JSON);if(profileJson!=null)dispatch("ev-native-owner-voice",profileJson);return;}
        if(WakeWordService.ACTION_VOICE_STATE.equals(action)){String stateJson=i.getStringExtra(WakeWordService.EXTRA_STATE_JSON);if(stateJson!=null)dispatch("ev-native-voice-state",stateJson);return;}
        if(!WakeWordService.ACTION_COMMAND.equals(action)) return; String command=i.getStringExtra(WakeWordService.EXTRA_COMMAND);
        if(command==null||command.trim().isEmpty()) return;
        String attributionJson=i.getStringExtra(WakeWordService.EXTRA_ATTRIBUTION_JSON);
        if(attributionJson!=null){dispatch("ev-native-voice-attribution",attributionJson);}
        boolean backgroundSpeaker=attributionJson!=null&&attributionJson.contains("\"speaker\":\"background_speaker\"");
        String n=command.trim().toLowerCase(Locale.ROOT);
        if(!backgroundSpeaker&&n.matches("whats?app\\s+(open|launch|start)(?:\\s+chey)?\\s*")){try{Intent launch=getPackageManager().getLaunchIntentForPackage("com.whatsapp");if(launch==null)launch=getPackageManager().getLaunchIntentForPackage("com.whatsapp.w4b");if(launch==null)throw new ActivityNotFoundException();startActivity(launch);}catch(Exception e){Toast.makeText(MainActivity.this,"WhatsApp is not installed",Toast.LENGTH_SHORT).show();}return;}
        dispatch("ev-native-command", command.trim());
    }};
    private void installCrashRecorder(){
        final Thread.UncaughtExceptionHandler previous=Thread.getDefaultUncaughtExceptionHandler();
        if(previous!=null&&previous.getClass().getName().startsWith("com.evassistant.mobile."))return;
        Thread.setDefaultUncaughtExceptionHandler((thread,throwable)->{
            try{
                StringBuilder sb=new StringBuilder();
                sb.append(throwable.getClass().getSimpleName());
                if(throwable.getMessage()!=null&&!throwable.getMessage().isEmpty()){
                    String msg=throwable.getMessage().replaceAll("(AIza|sk-|gsk_|tvly-)[A-Za-z0-9_-]+","[redacted]");
                    if(msg.length()>240)msg=msg.substring(0,240);
                    sb.append(": ").append(msg);
                }
                StackTraceElement[] trace=throwable.getStackTrace();
                if(trace!=null&&trace.length>0)sb.append(" @ ").append(trace[0].getClassName()).append(".").append(trace[0].getMethodName()).append(":").append(trace[0].getLineNumber());
                getApplicationContext().getSharedPreferences(CRASH_PREFS,MODE_PRIVATE).edit().putString(KEY_LAST_CRASH,sb.toString()).commit();
            }catch(Throwable ignored){}
            if(previous!=null)previous.uncaughtException(thread,throwable);
        });
    }
    private String readLastCrash(){
        try{return getSharedPreferences(CRASH_PREFS,MODE_PRIVATE).getString(KEY_LAST_CRASH,"");}
        catch(RuntimeException ignored){return "";}
    }
    private void clearLastCrashInternal(){
        try{getSharedPreferences(CRASH_PREFS,MODE_PRIVATE).edit().remove(KEY_LAST_CRASH).apply();}
        catch(RuntimeException ignored){}
    }
    private void emitAppVoiceState(String state,boolean speaking,String detail){
        emitAppVoiceState(state,speaking,detail,"app_tts");
    }
    private void emitAppVoiceState(String state,boolean speaking,String detail,String source){
        try{
            JSONObject payload=new JSONObject();
            payload.put("state",state);
            payload.put("language",VoiceClarity.getLanguage(this));
            payload.put("listening",false);
            payload.put("speaking",speaking);
            payload.put("source","app_tts");
            payload.put("ttsProvider",source==null?"android_tts":source);
            payload.put("hasAudioFocus",appHasAudioFocus||ElevenLabsPlayer.isPlaying());
            if(detail!=null&&!detail.isEmpty())payload.put("detail",detail);
            if(!WakeWordService.isRunning())EVAccessibilityService.updateVoiceOverlayState(state);
            dispatch("ev-native-voice-state",payload.toString());
        }catch(Exception ignored){}
    }
    private String buildPermissionStatusJson(){
        boolean speechAvailable=false;
        try{speechAvailable=SpeechRecognizer.isRecognitionAvailable(MainActivity.this);}catch(RuntimeException ignored){}
        return "{\"microphone\":"+hasRecordAudioPermission()
            +",\"notifications\":"+hasNotificationPermission()
            +",\"accessibility\":"+EVAccessibilityService.isEnabled(MainActivity.this)
            +",\"screenCapture\":"+ScreenCaptureService.isActive()
            +",\"overlayVisible\":"+(!EVOverlay.isHidden(MainActivity.this))
            +",\"overlayMode\":\"accessibility_overlay\""
            +",\"speechRecognition\":"+speechAvailable
            +",\"notificationListenerRequired\":false}";
    }
    private void emitPermissionsUpdated(){
        dispatch("ev-native-permissions-updated",buildPermissionStatusJson());
    }
    private void requestAppAudioFocus(){
        try{
            if(appAudioManager==null)appAudioManager=(AudioManager)getSystemService(AUDIO_SERVICE);
            if(appAudioManager==null||appHasAudioFocus)return;
            AudioAttributes attrs=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
            appFocusRequest=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).setOnAudioFocusChangeListener(appFocusListener).build();
            appHasAudioFocus=appAudioManager.requestAudioFocus(appFocusRequest)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }catch(RuntimeException ignored){}
    }
    private void abandonAppAudioFocus(){
        try{
            if(appAudioManager!=null&&appFocusRequest!=null&&appHasAudioFocus){
                appAudioManager.abandonAudioFocusRequest(appFocusRequest);
                appHasAudioFocus=false;
            }
        }catch(RuntimeException ignored){}
    }
    private boolean appTtsTriedGoogleEngine;
    private void initAppTts(){
        initAppTts(null);
    }
    private void initAppTts(String enginePackage){
        try{
            TextToSpeech.OnInitListener listener=status->{
                appTtsReady=(status==TextToSpeech.SUCCESS);
                if(appTtsReady){
                    try{
                        appTts.setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build());
                    }catch(RuntimeException ignored){}
                    appTts.setOnUtteranceProgressListener(new UtteranceProgressListener(){
                        @Override public void onStart(String utteranceId){
                            deviceHeartbeatHandler.post(()->{appTtsSpeaking=true;emitAppVoiceState("speaking",true,"","android_tts");});
                        }
                        @Override public void onDone(String utteranceId){
                            deviceHeartbeatHandler.post(()->onAppUtteranceFinished(utteranceId,false));
                        }
                        @Override public void onError(String utteranceId){
                            deviceHeartbeatHandler.post(()->onAppUtteranceFinished(utteranceId,true));
                        }
                    });
                    int langRes=VoiceClarity.applyVoiceSettingsChecked(MainActivity.this,appTts,VoiceClarity.getLanguage(MainActivity.this),pendingAppSpeech);
                    if(langRes==TextToSpeech.LANG_MISSING_DATA||langRes==TextToSpeech.LANG_NOT_SUPPORTED){
                        emitAppVoiceState("tts_lang_missing",false,VoiceClarity.getLanguage(MainActivity.this),"android_tts");
                    }
                    if(pendingAppSpeech!=null){
                        String next=pendingAppSpeech;pendingAppSpeech=null;
                        speakWithAppTts(next);
                    }
                }else if(!appTtsTriedGoogleEngine&&!"com.google.android.tts".equals(enginePackage)){
                    appTtsTriedGoogleEngine=true;
                    try{if(appTts!=null)appTts.shutdown();}catch(RuntimeException ignored){}
                    appTts=null;
                    initAppTts("com.google.android.tts");
                }else{
                    pendingAppSpeech=null;
                    emitAppVoiceState("tts_error",false,"Android Text-to-Speech failed to initialize. Install Speech Services by Google.","android_tts");
                }
            };
            appTts=(enginePackage==null)?new TextToSpeech(getApplicationContext(),listener):new TextToSpeech(getApplicationContext(),listener,enginePackage);
        }catch(RuntimeException ignored){
            appTts=null;appTtsReady=false;pendingAppSpeech=null;
            emitAppVoiceState("tts_error",false,"Android Text-to-Speech is unavailable on this device.","android_tts");
        }
    }
    private boolean isMediaVolumeMuted(){
        try{
            if(appAudioManager==null)appAudioManager=(AudioManager)getSystemService(AUDIO_SERVICE);
            return appAudioManager!=null&&appAudioManager.getStreamVolume(AudioManager.STREAM_MUSIC)==0;
        }catch(RuntimeException ignored){return false;}
    }
    private void onAppUtteranceFinished(String utteranceId,boolean isError){
        if(!isError&&finalAppUtteranceId!=null&&!finalAppUtteranceId.equals(utteranceId))return;
        finalAppUtteranceId=null;
        appTtsSpeaking=false;
        abandonAppAudioFocus();
        emitAppVoiceState(isError?"tts_error":"idle",false,isError?"Speech synthesis failed. Check TTS voice data in Android Settings.":"","android_tts");
    }
    private void speakWithElevenLabsOrFallback(String rawText){
        final String token=ttsSessionToken;
        stopAppTts();
        if(isMediaVolumeMuted()){
            emitAppVoiceState("tts_muted",false,"Media volume is 0. Turn up your phone volume to hear EV.","android_tts");
        }
        if(ElevenLabsPlayer.canAttempt(token)){
            ElevenLabsPlayer.speak(this,rawText,token,new ElevenLabsPlayer.Listener(){
                @Override public void onPlaybackStarted(){
                    appTtsSpeaking=true;
                    emitAppVoiceState("speaking",true,"","elevenlabs");
                }
                @Override public void onPlaybackCompleted(){
                    appTtsSpeaking=false;
                    emitAppVoiceState("idle",false,"","elevenlabs");
                }
                @Override public void onFallbackNeeded(String code,String message){
                    appTtsSpeaking=false;
                    emitAppVoiceState("tts_fallback",false,message==null?code:message,"android_tts_fallback");
                    speakWithAppTts(rawText);
                }
            });
            return;
        }
        speakWithAppTts(rawText);
    }
    private void speakWithAppTts(String rawText){
        String cleaned=VoiceClarity.cleanForSpeech(rawText);
        if(cleaned.isEmpty())return;
        if(appTts==null){pendingAppSpeech=cleaned;initAppTts();return;}
        if(!appTtsReady){pendingAppSpeech=cleaned;return;}
        try{
            if(isMediaVolumeMuted()){
                emitAppVoiceState("tts_muted",false,"Media volume is 0. Turn up your phone volume to hear EV.","android_tts");
            }
            int langRes=VoiceClarity.applyVoiceSettingsChecked(this,appTts,VoiceClarity.getLanguage(this),cleaned);
            if(langRes==TextToSpeech.LANG_MISSING_DATA||langRes==TextToSpeech.LANG_NOT_SUPPORTED){
                String missingLang=VoiceClarity.containsTelugu(cleaned)?"te-IN":VoiceClarity.getLanguage(this);
                emitAppVoiceState("tts_lang_missing",false,missingLang,"android_tts");
            }
            String[] chunks=cleaned.split("(?<=[.!?।])\\s+");
            ArrayList<String> nonEmpty=new ArrayList<>();
            for(String raw:chunks){String chunk=raw.trim();if(!chunk.isEmpty())nonEmpty.add(chunk);}
            if(nonEmpty.isEmpty())return;
            requestAppAudioFocus();
            String batch="ev-app-"+SystemClock.elapsedRealtime()+"-";
            finalAppUtteranceId=batch+(nonEmpty.size()-1);
            appTtsSpeaking=true;
            boolean anyQueued=false;
            for(int i=0;i<nonEmpty.size();i++){
                int mode=(i==0)?TextToSpeech.QUEUE_FLUSH:TextToSpeech.QUEUE_ADD;
                int res=appTts.speak(nonEmpty.get(i),mode,null,batch+i);
                if(res==TextToSpeech.SUCCESS){
                    anyQueued=true;
                    if(i<nonEmpty.size()-1)appTts.playSilentUtterance(140L,TextToSpeech.QUEUE_ADD,batch+"p"+i);
                }
            }
            if(!anyQueued){
                // Retry once with universal Locale.US in case the selected voice/engine rejected the first locale.
                appTts.setLanguage(Locale.US);
                int retryRes=appTts.speak(cleaned,TextToSpeech.QUEUE_FLUSH,null,batch+"retry");
                if(retryRes!=TextToSpeech.SUCCESS){
                    finalAppUtteranceId=null;appTtsSpeaking=false;abandonAppAudioFocus();
                    emitAppVoiceState("tts_error",false,"Android TTS engine rejected speech output. Check Speech Services by Google.","android_tts");
                }else{
                    finalAppUtteranceId=batch+"retry";
                }
            }
        }catch(RuntimeException ignored){
            finalAppUtteranceId=null;appTtsSpeaking=false;abandonAppAudioFocus();
            emitAppVoiceState("tts_error",false,"Could not play speech output.","android_tts");
        }
    }
    private void stopAppTts(){
        ElevenLabsPlayer.stop();
        pendingAppSpeech=null;
        finalAppUtteranceId=null;
        boolean wasSpeaking=appTtsSpeaking;
        appTtsSpeaking=false;
        if(appTts!=null){try{appTts.stop();}catch(RuntimeException ignored){}}
        abandonAppAudioFocus();
        if(wasSpeaking)emitAppVoiceState("idle",false,"","android_tts");
    }
    private boolean safeStartForegroundService(Intent intent,String failureMessage){
        try{
            startForegroundService(intent);
            return true;
        }catch(RuntimeException error){
            if(failureMessage!=null&&!failureMessage.isEmpty()){
                Toast.makeText(this,failureMessage,Toast.LENGTH_SHORT).show();
            }
            return false;
        }
    }
    @Override protected void onCreate(Bundle state){
        installCrashRecorder();
        super.onCreate(state);
        try{getWindow().setStatusBarColor(0xff05060f);getWindow().setNavigationBarColor(0xff05060f);}catch(RuntimeException ignored){}
        FrameLayout root=new FrameLayout(this);
        loadStatus=createLoadStatus();
        try{
            webView=new WebView(this);
            root.addView(webView,new FrameLayout.LayoutParams(-1,-1));
        }catch(Throwable error){
            webView=null;
            root.addView(loadStatus,new FrameLayout.LayoutParams(-1,-1));
            setContentView(root);
            showLoadStatus("EV could not initialize Android System WebView ("+error.getClass().getSimpleName()+"). Please update Android System WebView from the Play Store and tap Retry.",true);
            return;
        }
        root.addView(loadStatus,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        String previousCrash=readLastCrash();
        if(!previousCrash.isEmpty()){
            showCrashNotice(previousCrash);
        }
        initAppTts();
        WebSettings s=webView.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setAllowFileAccessFromFileURLs(false); s.setAllowUniversalAccessFromFileURLs(false); s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW); s.setSafeBrowsingEnabled(true);
        advancedBridge=new AdvancedIntelligenceBridge(this,(event,payload)->dispatch(event,payload),this::isTrustedCurrentPage);
        try{deviceControlClient=new DeviceControlClient(this,(event,payload)->dispatch(event,payload));}
        catch(RuntimeException error){deviceControlClient=null;Toast.makeText(this,error.getMessage()==null?"Device pairing unavailable.":error.getMessage(),Toast.LENGTH_LONG).show();}
        webView.addJavascriptInterface(new NativeBridge(),"EVNative");
        webView.addJavascriptInterface(advancedBridge,"EVAdvanced");
        webView.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                if(!BuildConfig.EV_USE_BUNDLED_FRONTEND||r==null||r.getUrl()==null||!"GET".equalsIgnoreCase(r.getMethod()))return super.shouldInterceptRequest(v,r);
                Uri u=r.getUrl();
                if(!isTrustedPage(u))return super.shouldInterceptRequest(v,r);
                return serveBundledAsset(u);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){if(r==null||r.getUrl()==null)return true;if(!r.isForMainFrame()&&!isTrustedPage(r.getUrl()))return true;return openExternalIfNeeded(r.getUrl());}
            @Override public boolean shouldOverrideUrlLoading(WebView v,String u){return u==null||openExternalIfNeeded(Uri.parse(u));}
            @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){
                super.onPageStarted(v,url,icon);
                if(url!=null&&isTrustedPage(Uri.parse(url))){
                    showLoadStatus("Loading EV…",false);
                    v.evaluateJavascript("(function(){try{if(window.__evStartupGuardInstalled)return;window.__evStartupGuardInstalled=true;var original=Storage.prototype.removeItem;var startup=true;Storage.prototype.removeItem=function(key){if(startup&&(key==='ev_pa_chat_memory'||key==='jarvis_chat_memory'))return;return original.call(this,key)};window.addEventListener('DOMContentLoaded',function(){setTimeout(function(){startup=false},250)},{once:true});}catch(e){}})();",null);
                }
            }
            @Override public void onPageFinished(WebView v,String u){super.onPageFinished(v,u);if(isTrustedCurrentPage()){loadStatus.setVisibility(View.GONE);dispatchPendingShare();dispatchPendingDeepLink();}else showLoadStatus("EV could not open this page. Check the configured EV frontend URL.",true);}
            @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError error){super.onReceivedError(v,request,error);if(request!=null&&request.isForMainFrame())showLoadStatus("EV could not load. Check your internet connection, then retry.",true);}
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest request,WebResourceResponse response){super.onReceivedHttpError(v,request,response);if(request!=null&&response!=null&&request.isForMainFrame()&&response.getStatusCode()>=400)showLoadStatus("EV's frontend returned an error. Check the deployment, then retry.",true);}
            @Override public void onReceivedSslError(WebView v,SslErrorHandler handler,android.net.http.SslError error){if(handler!=null)handler.cancel();showLoadStatus("EV's secure connection could not be verified. Check your network and retry.",true);}
        });
        webView.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(final PermissionRequest r){if(r==null)return;runOnUiThread(()->{boolean audioRequested=Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);if(audioRequested&&hasRecordAudioPermission()&&isTrustedOrigin(r.getOrigin())&&isTrustedCurrentPage())r.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});else if(audioRequested&&!hasRecordAudioPermission()&&isTrustedOrigin(r.getOrigin())&&isTrustedCurrentPage()){pendingPermissionRequest=r;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},AUDIO_REQUEST);}else r.deny();});}
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){if(!isTrustedCurrentPage()||p==null)return false;if(fileCallback!=null)fileCallback.onReceiveValue(null);fileCallback=cb;try{startActivityForResult(p.createIntent(),FILE_REQUEST);}catch(Exception e){fileCallback=null;return false;}return true;}
        });
        String url=BuildConfig.EV_START_URL;
        if(url==null||!"https".equalsIgnoreCase(Uri.parse(url).getScheme())){showLoadStatus("EV frontend URL must use HTTPS.",false);return;}
        webView.loadUrl(url);
        handleIntent(getIntent());
    }
    private void showCrashNotice(String summary){
        runOnUiThread(()->new AlertDialog.Builder(this)
            .setTitle("EV recovered from a previous error")
            .setMessage("Last error details (stored only on this device):\n\n"+summary)
            .setPositiveButton("Dismiss",(d,w)->clearLastCrashInternal())
            .setCancelable(true)
            .show());
    }
    private View createLoadStatus(){
        LinearLayout panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);panel.setGravity(Gravity.CENTER);panel.setPadding(32,32,32,32);panel.setBackgroundColor(0xff05060f);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.ev_logo);logo.setContentDescription("EV");
        TextView title=new TextView(this);title.setText("EV");title.setTextColor(Color.WHITE);title.setTextSize(32);title.setTypeface(Typeface.DEFAULT,Typeface.BOLD);title.setGravity(Gravity.CENTER);
        loadMessage=new TextView(this);loadMessage.setTextColor(0xffc7d2ef);loadMessage.setTextSize(16);loadMessage.setGravity(Gravity.CENTER);loadMessage.setPadding(0,20,0,20);
        loadRetry=new Button(this);loadRetry.setText("Retry");loadRetry.setOnClickListener(v->{if(webView==null){recreate();return;}showLoadStatus("Loading EV…",false);webView.loadUrl(BuildConfig.EV_START_URL);});
        int logoSize=Math.round(144*getResources().getDisplayMetrics().density);
        panel.addView(logo,new LinearLayout.LayoutParams(logoSize,logoSize));panel.addView(title,new LinearLayout.LayoutParams(-1,-2));panel.addView(loadMessage,new LinearLayout.LayoutParams(-1,-2));panel.addView(loadRetry,new LinearLayout.LayoutParams(-2,-2));
        return panel;
    }
    private void showLoadStatus(String message,boolean retryEnabled){if(loadMessage==null||loadStatus==null)return;loadMessage.setText(message);loadStatus.setVisibility(View.VISIBLE);if(loadRetry!=null)loadRetry.setVisibility(retryEnabled?View.VISIBLE:View.GONE);}
    @Override protected void onNewIntent(Intent i){super.onNewIntent(i);setIntent(i);handleIntent(i);}
    private void handleIntent(Intent i){
        if(i==null||webView==null)return; String a=i.getAction(); Uri u=i.getData();
        if(Intent.ACTION_VIEW.equals(a)&&u!=null){if(isTrustedPage(u)){pendingDeepLink=u.toString();webView.loadUrl(pendingDeepLink);}return;}
        if(!Intent.ACTION_SEND.equals(a)&&!Intent.ACTION_SEND_MULTIPLE.equals(a))return;
        try { JSONObject p=new JSONObject(); p.put("mimeType",i.getType()==null?"application/octet-stream":i.getType());
            CharSequence title=i.getCharSequenceExtra(Intent.EXTRA_TITLE), text=i.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if(title!=null)p.put("title",title.toString()); if(text!=null)p.put("text",text.toString()); JSONArray fs=new JSONArray(); ClipData clip=i.getClipData();
            if(clip!=null)for(int n=0;n<clip.getItemCount();n++)addShareUri(fs,clip.getItemAt(n).getUri(),i.getType()); else {Uri stream=i.getParcelableExtra(Intent.EXTRA_STREAM);if(stream!=null)addShareUri(fs,stream,i.getType());}
            p.put("files",fs);p.put("previewOnly",true);pendingShareJson=p.toString();dispatchPendingShare();
        } catch(Exception ignored){Toast.makeText(this,"Unable to preview shared content",Toast.LENGTH_SHORT).show();}
    }
    private void addShareUri(JSONArray fs,Uri u,String type)throws Exception{if(u==null)return;JSONObject f=new JSONObject();f.put("uri",u.toString());f.put("name",u.getLastPathSegment()==null?"Shared item":u.getLastPathSegment());f.put("mimeType",type==null?"application/octet-stream":type);fs.put(f);}
    private void dispatchPendingShare(){if(webView==null||pendingShareJson==null||!isTrustedCurrentPage())return;String q=JSONObject.quote(pendingShareJson);webView.post(()->webView.evaluateJavascript("window.dispatchEvent(new CustomEvent('ev-share',{detail:JSON.parse("+q+")}));",null));}
    private void dispatchPendingDeepLink(){if(webView==null||pendingDeepLink==null||!isTrustedCurrentPage())return;String link=pendingDeepLink;pendingDeepLink=null;dispatch("ev-native-deeplink",link);}
    private void dispatch(String event,String value){if(webView==null||!isTrustedCurrentPage())return;webView.post(()->webView.evaluateJavascript("window.dispatchEvent(new CustomEvent("+JSONObject.quote(event)+",{detail:"+JSONObject.quote(value)+"}));",null));}
    private String JSONObjectQuote(String s){return org.json.JSONObject.quote(s);}
    @Override protected void onStart(){super.onStart();try{IntentFilter f=new IntentFilter(WakeWordService.ACTION_COMMAND);f.addAction(WakeWordService.ACTION_VOICE_STATE);f.addAction(WakeWordService.ACTION_OWNER_VOICE_STATUS);f.addAction(ScreenCaptureService.ACTION_STATE);ContextCompat.registerReceiver(this,wakeReceiver,f,ContextCompat.RECEIVER_NOT_EXPORTED);}catch(RuntimeException ignored){}}
    @Override protected void onStop(){try{unregisterReceiver(wakeReceiver);}catch(Exception ignored){}super.onStop();}
    @Override protected void onResume(){super.onResume();deviceHeartbeatHandler.removeCallbacks(deviceHeartbeat);lastDeviceStatusAt=SystemClock.elapsedRealtime();if(deviceControlClient!=null)deviceControlClient.refreshStatus();deviceHeartbeatHandler.post(deviceHeartbeat);emitPermissionsUpdated();if(EVOverlay.takeTalkRequest()){if(hasRecordAudioPermission())safeStartForegroundService(new Intent(this,WakeWordService.class).setAction(WakeWordService.ACTION_PUSH_TO_TALK),"Tap Talk inside EV to start voice listening.");else requestWakePermissions();}if(EVOverlay.takeScreenAssistRequest()){dispatch("ev-native-screen-assist","{\"action\":\"inspect_screen\"}");}}
    @Override protected void onPause(){deviceHeartbeatHandler.removeCallbacks(deviceHeartbeat);super.onPause();}
    private boolean openExternalIfNeeded(Uri u){if(u==null)return true;if(isTrustedPage(u))return false;String scheme=u.getScheme();if("https".equalsIgnoreCase(scheme)||"whatsapp".equalsIgnoreCase(scheme)||"mailto".equalsIgnoreCase(scheme)||"tel".equalsIgnoreCase(scheme)){try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception e){Toast.makeText(this,"No app can open this link",Toast.LENGTH_SHORT).show();}return true;}Toast.makeText(this,"EV blocked an insecure or unsupported link.",Toast.LENGTH_SHORT).show();return true;}
    private WebResourceResponse serveBundledAsset(Uri page){
        try{
            Uri trusted=Uri.parse(BuildConfig.EV_START_URL);
            String root=trusted.getPath();
            if(root==null||root.isEmpty())root="/";
            if(!root.endsWith("/"))root+="/";
            String rawPath=page.getPath();
            if(rawPath==null||!rawPath.startsWith(root))return null;
            String rel=rawPath.substring(root.length());
            if(rel.isEmpty()||rel.endsWith("/"))rel+="index.html";
            if(rel.startsWith("/")||rel.contains("..")||rel.contains("\\")||rel.indexOf('\0')>=0)return null;
            InputStream stream=getAssets().open(BUNDLED_ASSET_DIR+"/"+rel);
            String mime=mimeTypeForAsset(rel);
            String encoding=mime.startsWith("text/")||mime.equals("application/javascript")||mime.equals("application/json")||mime.equals("image/svg+xml")?"UTF-8":null;
            HashMap<String,String> headers=new HashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("X-EV-Frontend-Source","bundled");
            return new WebResourceResponse(mime,encoding,200,"OK",headers,stream);
        }catch(IOException ignored){
            return null;
        }catch(RuntimeException ignored){
            return null;
        }
    }
    private String mimeTypeForAsset(String path){
        String lower=path.toLowerCase(Locale.ROOT);
        if(lower.endsWith(".html")||lower.endsWith(".htm"))return "text/html";
        if(lower.endsWith(".css"))return "text/css";
        if(lower.endsWith(".js")||lower.endsWith(".mjs"))return "application/javascript";
        if(lower.endsWith(".json")||lower.endsWith(".webmanifest"))return "application/json";
        if(lower.endsWith(".svg"))return "image/svg+xml";
        if(lower.endsWith(".png"))return "image/png";
        if(lower.endsWith(".jpg")||lower.endsWith(".jpeg"))return "image/jpeg";
        if(lower.endsWith(".webp"))return "image/webp";
        if(lower.endsWith(".ico"))return "image/x-icon";
        if(lower.endsWith(".woff2"))return "font/woff2";
        if(lower.endsWith(".woff"))return "font/woff";
        if(lower.endsWith(".ttf"))return "font/ttf";
        return "application/octet-stream";
    }
    private boolean isTrustedOrigin(Uri o){try{Uri trusted=Uri.parse(BuildConfig.EV_START_URL);return o!=null&&o.getUserInfo()==null&&"https".equalsIgnoreCase(o.getScheme())&&"https".equalsIgnoreCase(trusted.getScheme())&&o.getHost()!=null&&o.getHost().equalsIgnoreCase(trusted.getHost())&&effectivePort(o)==effectivePort(trusted);}catch(RuntimeException ignored){return false;}}
    private boolean isTrustedPage(Uri page){try{if(!isTrustedOrigin(page))return false;Uri trusted=Uri.parse(BuildConfig.EV_START_URL);String root=trusted.getPath();if(root==null||root.isEmpty())root="/";if(!root.endsWith("/"))root+="/";return page.getPath()!=null&&page.getPath().startsWith(root);}catch(RuntimeException ignored){return false;}}
    private boolean isTrustedCurrentPage(){try{return webView!=null&&webView.getUrl()!=null&&isTrustedPage(Uri.parse(webView.getUrl()));}catch(RuntimeException ignored){return false;}}
    private int effectivePort(Uri uri){return uri.getPort()==-1?443:uri.getPort();}
    private boolean hasRecordAudioPermission(){return checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED;}
    private boolean hasNotificationPermission(){return Build.VERSION.SDK_INT<33||checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED;}
    private void requestWakePermissions(){ArrayList<String> p=new ArrayList<>();if(!hasRecordAudioPermission())p.add(Manifest.permission.RECORD_AUDIO);if(Build.VERSION.SDK_INT>=33&&!hasNotificationPermission())p.add(Manifest.permission.POST_NOTIFICATIONS);if(p.isEmpty())startWakeService();else requestPermissions(p.toArray(new String[0]),WAKE_REQUEST);}
    private void startWakeService(){if(!hasRecordAudioPermission())return;safeStartForegroundService(new Intent(this,WakeWordService.class),"Could not start EV voice service right now.");}
    private void stopWakeService(){try{stopService(new Intent(this,WakeWordService.class));}catch(RuntimeException ignored){}}
    private final class NativeBridge{
        @JavascriptInterface public void enableWakeWord(){if(!isTrustedCurrentPage())return;runOnUiThread(MainActivity.this::requestWakePermissions);}
        @JavascriptInterface public void requestScreenCapture(){if(!isTrustedCurrentPage())return;advancedBridge.requestScreenCapture();}
        @JavascriptInterface public void stopScreenCapture(){if(!isTrustedCurrentPage())return;runOnUiThread(()->ScreenCaptureService.stop(MainActivity.this));}
        @JavascriptInterface public void chooseSourceFile(){if(!isTrustedCurrentPage())return;advancedBridge.chooseSourceFile();}
        @JavascriptInterface public void chooseContactToCall(){if(!isTrustedCurrentPage())return;runOnUiThread(MainActivity.this::chooseContactForDialer);}
        @JavascriptInterface public void launchSafeIntent(String action){if(!isTrustedCurrentPage())return;advancedBridge.launchSafeIntent(action);}
        @JavascriptInterface public void disableWakeWord(){if(!isTrustedCurrentPage())return;runOnUiThread(MainActivity.this::stopWakeService);}
        @JavascriptInterface public void startPushToTalk(String lang){if(!isTrustedCurrentPage())return;runOnUiThread(()->{if(!hasRecordAudioPermission()){requestWakePermissions();return;}Intent i=new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_PUSH_TO_TALK);if(VoiceClarity.isSupportedLanguage(lang)){VoiceClarity.setLanguage(MainActivity.this,lang);i.putExtra(WakeWordService.EXTRA_LANGUAGE,lang);}safeStartForegroundService(i,"Could not start voice listening.");});}
        @JavascriptInterface public void cancelSpeech(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{stopAppTts();if(!WakeWordService.isRunning())return;try{startService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_CANCEL_SPEECH));}catch(RuntimeException ignored){}});}
        @JavascriptInterface public void setTtsSessionToken(String token){if(!isTrustedCurrentPage())return;String cleaned=token==null?"":token.trim();ttsSessionToken=cleaned.length()<=2048?cleaned:"";}
        @JavascriptInterface public void speakText(String text){if(!isTrustedCurrentPage()||text==null||text.trim().isEmpty())return;String clipped=text.trim();if(clipped.length()>1600)clipped=clipped.substring(0,1600);final String speakVal=clipped;final String tokenVal=ttsSessionToken;runOnUiThread(()->{if(WakeWordService.isRunning()&&hasRecordAudioPermission()){stopAppTts();try{startService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_SPEAK_TEXT).putExtra(WakeWordService.EXTRA_TEXT,speakVal).putExtra(WakeWordService.EXTRA_AUTH_TOKEN,tokenVal));return;}catch(RuntimeException ignored){}}speakWithElevenLabsOrFallback(speakVal);});}
        @JavascriptInterface public void requestMicrophonePermission(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{if(hasRecordAudioPermission()){emitPermissionsUpdated();return;}requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},MIC_ONLY_REQUEST);});}
        @JavascriptInterface public void setVoiceLanguage(String lang){if(!isTrustedCurrentPage())return;if(!VoiceClarity.isSupportedLanguage(lang))return;runOnUiThread(()->{VoiceClarity.setLanguage(MainActivity.this,lang);if(appTtsReady&&appTts!=null)VoiceClarity.applyVoiceSettings(MainActivity.this,appTts,lang,null);if(!WakeWordService.isRunning())return;try{startService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_SET_LANGUAGE).putExtra(WakeWordService.EXTRA_LANGUAGE,lang));}catch(RuntimeException ignored){}});}
        @JavascriptInterface public String getAvailableVoices(){if(!isTrustedCurrentPage())return "[]";return VoiceClarity.listAvailableVoicesJson(appTts);}
        @JavascriptInterface public void setTtsVoice(String voiceName){if(!isTrustedCurrentPage())return;runOnUiThread(()->{VoiceClarity.setVoiceName(MainActivity.this,voiceName);if(appTtsReady&&appTts!=null)VoiceClarity.applyVoiceSettings(MainActivity.this,appTts,VoiceClarity.getLanguage(MainActivity.this),null);});}
        @JavascriptInterface public void setTtsRate(float rate){if(!isTrustedCurrentPage())return;runOnUiThread(()->{VoiceClarity.setRate(MainActivity.this,rate);if(appTtsReady&&appTts!=null)VoiceClarity.applyVoiceSettings(MainActivity.this,appTts,VoiceClarity.getLanguage(MainActivity.this),null);});}
        @JavascriptInterface public void setTtsPitch(float pitch){if(!isTrustedCurrentPage())return;runOnUiThread(()->{VoiceClarity.setPitch(MainActivity.this,pitch);if(appTtsReady&&appTts!=null)VoiceClarity.applyVoiceSettings(MainActivity.this,appTts,VoiceClarity.getLanguage(MainActivity.this),null);});}
        @JavascriptInterface public String getVoicePreferences(){if(!isTrustedCurrentPage())return "{}";return VoiceClarity.preferencesJson(MainActivity.this);}
        @JavascriptInterface public void clearLastCrash(){if(!isTrustedCurrentPage())return;clearLastCrashInternal();}
        @JavascriptInterface public void enrollOwnerVoice(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{if(!hasRecordAudioPermission()){requestWakePermissions();return;}safeStartForegroundService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_ENROLL_OWNER_VOICE),"Could not start owner voice enrollment.");});}
        @JavascriptInterface public void clearOwnerVoiceProfile(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{new OwnerVoiceProfile(MainActivity.this).clear();if(WakeWordService.isRunning()){try{startService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_CLEAR_OWNER_VOICE));}catch(RuntimeException ignored){}}dispatch("ev-native-owner-voice",new OwnerVoiceProfile(MainActivity.this).statusJson().toString());});}
        @JavascriptInterface public void setVoiceSensitivity(String level){if(!isTrustedCurrentPage())return;if(!"low".equalsIgnoreCase(level)&&!"balanced".equalsIgnoreCase(level)&&!"high".equalsIgnoreCase(level))return;runOnUiThread(()->{new OwnerVoiceProfile(MainActivity.this).setSensitivity(level);if(WakeWordService.isRunning()){try{startService(new Intent(MainActivity.this,WakeWordService.class).setAction(WakeWordService.ACTION_SET_SENSITIVITY).putExtra(WakeWordService.EXTRA_SENSITIVITY,level));}catch(RuntimeException ignored){}}dispatch("ev-native-owner-voice",new OwnerVoiceProfile(MainActivity.this).statusJson().toString());});}
        @JavascriptInterface public String ownerVoiceStatus(){if(!isTrustedCurrentPage())return "{}";return new OwnerVoiceProfile(MainActivity.this).statusJson().toString();}
        @JavascriptInterface public void setOverlayEnabled(boolean enabled){if(!isTrustedCurrentPage())return;runOnUiThread(()->EVAccessibilityService.setOverlayEnabled(MainActivity.this,enabled));}
        @JavascriptInterface public void pairAndroidDevice(String code){if(!isTrustedCurrentPage()){dispatch("ev-android-pairing","{\"ok\":false,\"message\":\"Pairing is available only from EV's trusted HTTPS page.\"}");return;}if(deviceControlClient==null){dispatch("ev-android-pairing","{\"ok\":false,\"message\":\"Android device pairing is unavailable. Check the HTTPS backend URL in the build configuration.\"}");return;}deviceControlClient.pair(code==null?"":code);}
        @JavascriptInterface public void refreshAndroidDeviceStatus(){if(!isTrustedCurrentPage())return;if(deviceControlClient!=null)deviceControlClient.refreshStatus();else dispatch("ev-android-device-status","{\"ok\":false,\"error\":true,\"message\":\"Android device pairing is unavailable. Check the HTTPS backend URL in the build configuration.\"}");}
        @JavascriptInterface public void disconnectAndroidDevice(){if(!isTrustedCurrentPage())return;if(deviceControlClient==null){dispatch("ev-android-device-status","{\"ok\":false,\"error\":true,\"message\":\"Android device pairing is unavailable. Check the HTTPS backend URL in the build configuration.\"}");return;}runOnUiThread(()->new AlertDialog.Builder(MainActivity.this).setTitle("Disconnect EV device").setMessage("Revoke this phone's EV device credential?").setNegativeButton("Cancel",(dialog,which)->dispatch("ev-android-device-status","{\"ok\":false,\"message\":\"Disconnect cancelled; this phone remains paired.\"}")).setPositiveButton("Disconnect",(dialog,which)->deviceControlClient.disconnect()).show());}
        @JavascriptInterface public String permissionStatus(){if(!isTrustedCurrentPage())return "{}";return buildPermissionStatusJson();}
        @JavascriptInterface public void openWhatsApp(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{try{Intent i=getPackageManager().getLaunchIntentForPackage("com.whatsapp");if(i==null)i=getPackageManager().getLaunchIntentForPackage("com.whatsapp.w4b");if(i==null)throw new ActivityNotFoundException();startActivity(i);}catch(Exception e){Toast.makeText(MainActivity.this,"WhatsApp is not installed",Toast.LENGTH_SHORT).show();}});}
        @JavascriptInterface public void openCamera(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{try{startActivity(new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE));}catch(Exception e){Toast.makeText(MainActivity.this,"No camera app is available",Toast.LENGTH_SHORT).show();}});}
        @JavascriptInterface public void openNotificationSettings(){if(!isTrustedCurrentPage())return;runOnUiThread(()->startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName())));}
        @JavascriptInterface public void openAccessibilitySettings(){if(!isTrustedCurrentPage())return;runOnUiThread(()->startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));}
        @JavascriptInterface public void openBatterySettings(){if(!isTrustedCurrentPage())return;runOnUiThread(()->{try{startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));}catch(Exception e){startActivity(new Intent(Settings.ACTION_SETTINGS));}});}
        @JavascriptInterface public void openAppSettings(){if(!isTrustedCurrentPage())return;runOnUiThread(()->startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName()))));}
        @JavascriptInterface public String nativeVersion(){return isTrustedCurrentPage()?"ev-android-0.6.2":"";}
    }
    private void chooseContactForDialer(){
        Intent pick=new Intent(Intent.ACTION_PICK,ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        try{startActivityForResult(pick,CONTACT_REQUEST);}catch(ActivityNotFoundException error){dispatch("ev-contact-call-status","No Android contacts picker is available.");}
    }
    private void confirmContactForDialer(Uri contactUri){
        String name=null,number=null;
        try(Cursor cursor=getContentResolver().query(contactUri,new String[]{ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,ContactsContract.CommonDataKinds.Phone.NUMBER},null,null,null)){
            if(cursor!=null&&cursor.moveToFirst()){name=cursor.getString(0);number=cursor.getString(1);}
        }catch(Exception error){dispatch("ev-contact-call-status","Android could not read the selected contact. No call was started.");return;}
        if(number==null||number.trim().isEmpty()){dispatch("ev-contact-call-status","The selected contact has no phone number. No call was started.");return;}
        final String selectedNumber=number.trim();
        String cleanedName=name==null?"":name.replaceAll("[\\p{Cntrl}]"," ").replaceAll("\\s+"," ").trim();
        if(cleanedName.length()>80)cleanedName=cleanedName.substring(0,80);
        String label=cleanedName.isEmpty()?"this contact":cleanedName;
        new AlertDialog.Builder(this).setTitle("Confirm call")
            .setMessage("Open the phone dialer for "+label+" ("+selectedNumber+")? EV will not place the call.")
            .setNegativeButton("Cancel",(dialog,which)->dispatch("ev-contact-call-status","Call cancelled. No call was started."))
            .setPositiveButton("Open dialer",(dialog,which)->{
                try{startActivity(new Intent(Intent.ACTION_DIAL,Uri.fromParts("tel",selectedNumber,null)));dispatch("ev-contact-call-status","The dialer opened. Review the number and tap Call there if you want to proceed.");}
                catch(ActivityNotFoundException error){dispatch("ev-contact-call-status","No phone dialer is available. No call was started.");}
            }).show();
    }
    private void emitSelectedFilePreview(Uri uri){
        if(uri==null)return;
        try{
            ContentResolver cr=getContentResolver();
            String mime=cr.getType(uri);
            String name=uri.getLastPathSegment();
            long size=-1L;
            try(android.database.Cursor cursor=cr.query(uri,null,null,null,null)){
                if(cursor!=null&&cursor.moveToFirst()){
                    int nIdx=cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                    int sIdx=cursor.getColumnIndex(android.provider.OpenableColumns.SIZE);
                    if(nIdx>=0&&cursor.getString(nIdx)!=null)name=cursor.getString(nIdx);
                    if(sIdx>=0&&!cursor.isNull(sIdx))size=cursor.getLong(sIdx);
                }
            }
            JSONObject payload=new JSONObject();
            payload.put("name",name==null?"Selected file":name);
            payload.put("mimeType",mime==null?"application/octet-stream":mime);
            if(size>=0)payload.put("size",size);
            if(mime!=null&&(mime.startsWith("text/")||"application/json".equals(mime))){
                try(java.io.InputStream is=cr.openInputStream(uri)){
                    if(is!=null){
                        byte[] buf=new byte[8192];
                        int read=is.read(buf);
                        if(read>0)payload.put("preview",new String(buf,0,read,java.nio.charset.StandardCharsets.UTF_8));
                    }
                }
            }
            dispatch("ev-native-file-selected",payload.toString());
        }catch(Exception ignored){
            dispatch("ev-native-file-selected","{\"error\":true,\"message\":\"Could not read selected file.\"}");
        }
    }
    @Override protected void onActivityResult(int req,int result,Intent data){super.onActivityResult(req,result,data);if(req==AdvancedIntelligenceBridge.SCREEN_CAPTURE_REQUEST){boolean ok=(result==RESULT_OK&&data!=null);if(ok){Intent svc=new Intent(this,ScreenCaptureService.class).setAction(ScreenCaptureService.ACTION_START).putExtra(ScreenCaptureService.EXTRA_RESULT_CODE,result).putExtra(ScreenCaptureService.EXTRA_RESULT_DATA,data);ok=safeStartForegroundService(svc,"Could not start screen capture service.");}if(advancedBridge!=null)advancedBridge.screenResult(ok);return;}if(req==1203){boolean chosen=(result==RESULT_OK&&data!=null&&data.getData()!=null);if(chosen)emitSelectedFilePreview(data.getData());if(advancedBridge!=null)advancedBridge.fileResult(chosen);return;}if(req==CONTACT_REQUEST){if(result==RESULT_OK&&data!=null&&data.getData()!=null)confirmContactForDialer(data.getData());else dispatch("ev-contact-call-status","Contact selection cancelled. No call was started.");return;}if(req==FILE_REQUEST&&fileCallback!=null){Uri[] r=WebChromeClient.FileChooserParams.parseResult(result,data);fileCallback.onReceiveValue(r);fileCallback=null;}}
    @Override public void onRequestPermissionsResult(int c,String[] p,int[] r){super.onRequestPermissionsResult(c,p,r);if(c==AUDIO_REQUEST&&pendingPermissionRequest!=null){if(hasRecordAudioPermission()&&isTrustedOrigin(pendingPermissionRequest.getOrigin())&&isTrustedCurrentPage())pendingPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});else pendingPermissionRequest.deny();pendingPermissionRequest=null;}else if(c==MIC_ONLY_REQUEST){if(!hasRecordAudioPermission()&&webView!=null)dispatch("ev-native-permission-denied","{\"permission\":\"microphone\"}");}else if(c==WAKE_REQUEST&&hasRecordAudioPermission()&&hasNotificationPermission())startWakeService();else if(c==WAKE_REQUEST&&webView!=null)dispatch("ev-native-permission-denied","{\"permission\":\"wake_word\"}");emitPermissionsUpdated();}
    @Override public void onBackPressed(){if(webView!=null&&webView.canGoBack())webView.goBack();else super.onBackPressed();}
    @Override protected void onDestroy(){ttsSessionToken="";ElevenLabsPlayer.stop();deviceHeartbeatHandler.removeCallbacksAndMessages(null);if(appTts!=null){try{appTts.stop();appTts.shutdown();}catch(RuntimeException ignored){}appTts=null;}abandonAppAudioFocus();if(deviceControlClient!=null)deviceControlClient.close();if(fileCallback!=null)fileCallback.onReceiveValue(null);if(webView!=null){webView.removeJavascriptInterface("EVNative");webView.removeJavascriptInterface("EVAdvanced");webView.destroy();}super.onDestroy();}
}
