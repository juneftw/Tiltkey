package app.tiltkey

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.IntentFilter
import android.net.Uri
import android.provider.Settings
import android.bluetooth.*
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.*
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject

@SuppressLint("MissingPermission", "SetJavaScriptEnabled")
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val thread = HandlerThread("hid").apply { start() }
    private val handler by lazy { Handler(thread.looper) }
    private val adapter: BluetoothAdapter? by lazy { getSystemService(BluetoothManager::class.java).adapter }
    private var hid: BluetoothHidDevice? = null
    private var proxyRequested = false
    @Volatile private var host: BluetoothDevice? = null
    private var status = Pair("starting", "")
    private var registered = false
    private var asked = false
    private val stalled = Runnable { show(if (host == null) "stalled" else "connected") }
    private val timedOut = Runnable { if (host == null) show("failed") }

    private val bluetoothChanges = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, -1)) {
                BluetoothAdapter.STATE_OFF -> {
                    host = null
                    registered = false
                    show("off")
                }
                BluetoothAdapter.STATE_ON -> start()
            }
        }
    }

    private val tv by lazy { packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK) }

    private val controller by lazy {
        Controller(handler) { id, data -> host?.let { hid?.sendReport(it, id, data) } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        registerReceiver(bluetoothChanges, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED))
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.settings.mediaPlaybackRequiresUserGesture = false
        // Served as https so that motion sensors are available. The page itself is local.
        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                assets.shouldInterceptRequest(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        }
        web.addJavascriptInterface(Bridge(), "TiltkeyNative")
        setContentView(FrameLayout(this).apply {
            fitsSystemWindows = true
            addView(web)
        })
        web.loadUrl("https://appassets.androidplatform.net/assets/controller.html")

        if (!tv && !allowed()) askPermission()
    }

    private fun askPermission() {
        if (Build.VERSION.SDK_INT >= 31) {
            asked = true
            requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE), 1)
        }
    }

    private fun allowed() = Build.VERSION.SDK_INT < 31 ||
        checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    override fun onResume() {
        super.onResume()
        start()
    }

    private fun start() {
        if (tv) return        // a TV is only controlled, so it needs no Bluetooth
        val bt = adapter ?: return show("unsupported")
        if (!allowed()) return show("permission")
        if (!bt.isEnabled) return show("off")
        if (host == null && !registered) {
            show("starting")
            web.removeCallbacks(stalled)
            web.postDelayed(stalled, 8000)
        }
        if (hid != null) return register()
        if (proxyRequested) return
        proxyRequested = bt.getProfileProxy(this, object : BluetoothProfile.ServiceListener {
            override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                hid = proxy as BluetoothHidDevice
                register()
            }
            override fun onServiceDisconnected(profile: Int) {
                hid = null
                host = null
                proxyRequested = false
                registered = false
                show("stalled")
            }
        }, BluetoothProfile.HID_DEVICE)
        if (!proxyRequested) show("unsupported")
    }

    private fun register() {
        if (host != null || registered) return
        val sdp = BluetoothHidDeviceAppSdpSettings("Tiltkey", "Phone controller", "Tiltkey",
            BluetoothHidDevice.SUBCLASS1_COMBO, Hid.descriptor)
        hid?.registerApp(sdp, null, null, mainExecutor, callback)
    }

    private val callback = object : BluetoothHidDevice.Callback() {
        override fun onAppStatusChanged(pluggedDevice: BluetoothDevice?, registered: Boolean) {
            this@MainActivity.registered = registered
            web.removeCallbacks(stalled)
            if (!registered) host = null
            if (host == null) show(if (registered) "ready" else "starting")
        }

        override fun onConnectionStateChanged(device: BluetoothDevice, state: Int) {
            when (state) {
                BluetoothProfile.STATE_CONNECTED -> {
                    host = device
                    web.removeCallbacks(timedOut)
                    show("connected", device.name ?: device.address)
                }
                BluetoothProfile.STATE_CONNECTING -> show("connecting")
                BluetoothProfile.STATE_DISCONNECTED -> {
                    // A failed attempt ends here too.
                    val wasConnecting = status.first == "connecting"
                    host = null
                    web.removeCallbacks(timedOut)
                    show(if (wasConnecting) "failed" else "ready")
                }
            }
        }

        override fun onGetReport(device: BluetoothDevice, type: Byte, id: Byte, bufferSize: Int) {
            hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_UNSUPPORTED_REQ)
        }

        override fun onSetReport(device: BluetoothDevice, type: Byte, id: Byte, data: ByteArray) {
            hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_SUCCESS)
        }
    }

    private fun show(code: String, detail: String = "") {
        status = Pair(code, detail)
        runOnUiThread {
            web.evaluateJavascript("window.tiltkeyState&&tiltkeyState('$code',${JSONObject.quote(detail)})", null)
        }
    }

    /** Methods the screen can call. */
    inner class Bridge {
        @JavascriptInterface fun send(json: String) {
            handler.post { runCatching { controller.handle(JSONObject(json)) } }
        }

        @JavascriptInterface fun ready() = show(status.first, status.second)

        /** Drops Bluetooth before connecting by pairing code. */
        @JavascriptInterface fun disconnect() = runOnUiThread {
            handler.post { controller.release() }
            host?.let { if (allowed()) hid?.disconnect(it) }
        }

        @JavascriptInterface fun receiverReady() = Receiver.instance != null

        @JavascriptInterface fun openAccessibility() = runOnUiThread {
            // Some TVs have no accessibility screen to open directly.
            runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                .onFailure { startActivity(Intent(Settings.ACTION_SETTINGS)) }
        }

        @JavascriptInterface fun receiverShow(on: Boolean) = runOnUiThread { Receiver.instance?.show(on) }

        @JavascriptInterface fun inject(json: String) = runOnUiThread {
            runCatching { Receiver.instance?.handle(JSONObject(json)) }
        }

        @JavascriptInterface fun isTV() = tv

        @JavascriptInterface fun landscape(on: Boolean) = runOnUiThread {
            requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }

        @JavascriptInterface fun devices(): String {
            val list = JSONArray()
            if (allowed()) adapter?.bondedDevices?.forEach {
                list.put(JSONObject().put("name", it.name ?: it.address).put("address", it.address))
            }
            return list.toString()
        }

        @JavascriptInterface fun connect(address: String) = runOnUiThread {
            val device = adapter?.takeIf { allowed() }?.getRemoteDevice(address)
            show("connecting")
            web.removeCallbacks(timedOut)
            web.postDelayed(timedOut, 15000)
            if (device == null || hid?.connect(device) != true) {
                web.removeCallbacks(timedOut)
                show("failed")
            }
        }

        @JavascriptInterface fun action(name: String) = runOnUiThread {
            when (name) {
                "enable" -> if (allowed()) startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
                    else askPermission()
                // After two refusals Android stops asking, so open the settings page.
                "permission" -> if (!asked || shouldShowRequestPermissionRationale(Manifest.permission.BLUETOOTH_CONNECT))
                    askPermission()
                    else startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null)))
                "retry" -> {
                    registered = false
                    hid?.unregisterApp()
                    start()
                }
                "discover" -> runCatching {
                    startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE)
                        .putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 120))
                    show("pairing")
                }.onFailure { show("permission") }
            }
        }
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) = start()

    override fun onPause() {
        handler.post { controller.release() }
        super.onPause()
    }

    // Leaving with Back must not end sharing.
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        moveTaskToBack(true)
    }

    override fun onDestroy() {
        hid?.let {
            if (allowed()) it.unregisterApp()
            adapter?.closeProfileProxy(BluetoothProfile.HID_DEVICE, it)
        }
        unregisterReceiver(bluetoothChanges)
        web.removeCallbacks(stalled)
        web.removeCallbacks(timedOut)
        thread.quitSafely()
        web.destroy()
        super.onDestroy()
    }
}
