package YOUR_VERIFIED_PACKAGE_NAME.billing // Replace with exact Play Console applicationId (do NOT invent)

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.webkit.JavascriptInterface
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams

/**
 * REFERENCE MODULE ONLY — NOT compiled inside this Web/PWA repository.
 * Copy into your separate Android Kotlin wrapper project that hosts GharKhata.
 *
 * Gradle dependency (Play Billing Library v7+):
 *   implementation("com.android.billingclient:billing-ktx:7.1.1")
 *
 * 7-DAY FREE TRIAL & SECURITY RULES:
 * 1. Google Play determines free-trial eligibility natively via `subscriptionOfferDetails`.
 *    A trial offer is eligible ONLY when Play returns a phase with priceAmountMicros == 0L
 *    and billingPeriod == "P7D".
 * 2. NEVER simulate a free trial or entitlement locally on Android.
 * 3. Always send `purchaseToken`, `productId`, and `packageName` to the backend:
 *    POST /api/billing/verify-play-purchase (with Authorization: Bearer <Firebase ID token>).
 * 4. Always acknowledge purchases on the backend via Google Play Developer API v3.
 * 5. Pass SHA-256(firebaseUid) as `obfuscatedAccountId` to bind purchases to one account.
 */
class PlayBillingManager(
    private val context: Context,
    private val activityProvider: () -> Activity?,
    private val onPurchaseCallback: (PurchaseBridgeEvent) -> Unit
) : PurchasesUpdatedListener {

    data class OfferEligibility(
        val productId: String,
        val eligibleForFreeTrial: Boolean,
        val trialPeriod: String? = null,
        val trialOfferId: String? = null,
        val formattedRecurringPrice: String? = null,
        val basePlanId: String? = null
    )

    data class PurchaseBridgeEvent(
        val ok: Boolean,
        val status: String, // "purchased" | "pending" | "canceled" | "error"
        val productId: String? = null,
        val offerId: String? = null,
        val purchaseToken: String? = null,
        val packageName: String = "",
        val message: String? = null
    )

    private val pendingParams = PendingPurchasesParams.newBuilder()
        .enableOneTimeProducts()
        .enablePrepaidPlans()
        .build()

    private val billingClient: BillingClient = BillingClient.newBuilder(context)
        .setListener(this)
        .enablePendingPurchases(pendingParams)
        .build()

    private val cachedProducts = mutableMapOf<String, ProductDetails>()

    fun connect(productIds: List<String>, onReady: (() -> Unit)? = null) {
        if (billingClient.isReady) {
            querySubscriptionProducts(productIds, onReady)
            return
        }
        billingClient.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                    querySubscriptionProducts(productIds, onReady)
                }
            }

            override fun onBillingServiceDisconnected() {
                // Reconnect lazily on next user purchase or restore action.
            }
        })
    }

    fun querySubscriptionProducts(productIds: List<String>, onDone: (() -> Unit)? = null) {
        val products = productIds.map { id ->
            QueryProductDetailsParams.Product.newBuilder()
                .setProductId(id)
                .setProductType(BillingClient.ProductType.SUBS)
                .build()
        }
        val params = QueryProductDetailsParams.newBuilder().setProductList(products).build()
        billingClient.queryProductDetailsAsync(params) { result, detailsList ->
            if (result.responseCode == BillingClient.BillingResponseCode.OK) {
                detailsList.forEach { cachedProducts[it.productId] = it }
            }
            onDone?.invoke()
        }
    }

    /**
     * Reads official Google Play pricing phases for a product.
     * Detects a genuine 7-day free trial offer (priceAmountMicros == 0L && billingPeriod == "P7D")
     * along with the post-trial recurring annual price.
     */
    fun getOfferEligibility(productId: String): OfferEligibility? {
        val details = cachedProducts[productId] ?: return null
        val offers = details.subscriptionOfferDetails.orEmpty()
        if (offers.isEmpty()) return null

        val trialOffer = offers.firstOrNull { offer ->
            offer.pricingPhases.pricingPhaseList.any { phase ->
                phase.priceAmountMicros == 0L && phase.billingPeriod == "P7D"
            }
        }
        val baseOffer = offers.firstOrNull { it.offerId == null } ?: offers.first()
        val recurringPhase = (trialOffer ?: baseOffer).pricingPhases.pricingPhaseList
            .lastOrNull { it.priceAmountMicros > 0L }

        return OfferEligibility(
            productId = productId,
            eligibleForFreeTrial = trialOffer != null,
            trialPeriod = if (trialOffer != null) "P7D" else null,
            trialOfferId = trialOffer?.offerId,
            formattedRecurringPrice = recurringPhase?.formattedPrice,
            basePlanId = (trialOffer ?: baseOffer).basePlanId
        )
    }

    fun launchAnnualSubscription(
        productId: String,
        obfuscatedAccountIdSha256: String,
        preferredOfferId: String? = null
    ) {
        val activity = activityProvider() ?: run {
            onPurchaseCallback(PurchaseBridgeEvent(false, "error", productId, message = "Activity unavailable"))
            return
        }
        val details = cachedProducts[productId] ?: run {
            onPurchaseCallback(PurchaseBridgeEvent(false, "error", productId, message = "Product not loaded from Play Console"))
            return
        }
        val offers = details.subscriptionOfferDetails.orEmpty()
        val chosenOffer = (
            if (!preferredOfferId.isNullOrBlank()) {
                offers.firstOrNull { it.offerId == preferredOfferId }
            } else null
        ) ?: offers.firstOrNull { offer ->
            offer.pricingPhases.pricingPhaseList.any { it.priceAmountMicros == 0L && it.billingPeriod == "P7D" }
        } ?: offers.firstOrNull { it.offerId == null } ?: offers.firstOrNull()

        if (chosenOffer == null) {
            onPurchaseCallback(PurchaseBridgeEvent(false, "error", productId, message = "No eligible annual offer found in Play Console"))
            return
        }

        val productParams = BillingFlowParams.ProductDetailsParams.newBuilder()
            .setProductDetails(details)
            .setOfferToken(chosenOffer.offerToken)
            .build()

        val flowParams = BillingFlowParams.newBuilder()
            .setProductDetailsParamsList(listOf(productParams))
            .setObfuscatedAccountId(obfuscatedAccountIdSha256)
            .build()

        val launchResult = billingClient.launchBillingFlow(activity, flowParams)
        if (launchResult.responseCode != BillingClient.BillingResponseCode.OK) {
            onPurchaseCallback(
                PurchaseBridgeEvent(false, "error", productId, chosenOffer.offerId, message = launchResult.debugMessage)
            )
        }
    }

    override fun onPurchasesUpdated(result: BillingResult, purchases: MutableList<Purchase>?) {
        when (result.responseCode) {
            BillingClient.BillingResponseCode.OK -> {
                purchases.orEmpty().forEach { purchase ->
                    val productId = purchase.products.firstOrNull()
                    when (purchase.purchaseState) {
                        Purchase.PurchaseState.PURCHASED -> {
                            onPurchaseCallback(
                                PurchaseBridgeEvent(
                                    ok = true,
                                    status = "purchased",
                                    productId = productId,
                                    purchaseToken = purchase.purchaseToken,
                                    packageName = context.packageName
                                )
                            )
                        }
                        Purchase.PurchaseState.PENDING -> {
                            onPurchaseCallback(
                                PurchaseBridgeEvent(
                                    ok = false,
                                    status = "pending",
                                    productId = productId,
                                    purchaseToken = purchase.purchaseToken,
                                    packageName = context.packageName,
                                    message = "Payment pending in Google Play."
                                )
                            )
                        }
                        else -> Unit
                    }
                }
            }
            BillingClient.BillingResponseCode.USER_CANCELED -> {
                onPurchaseCallback(PurchaseBridgeEvent(false, "canceled", message = "Purchase canceled by user."))
            }
            else -> {
                onPurchaseCallback(
                    PurchaseBridgeEvent(false, "error", message = result.debugMessage.ifBlank { "Google Play billing error." })
                )
            }
        }
    }

    fun queryActiveSubscriptions(onResult: (List<Pair<String, String>>) -> Unit) {
        val params = QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS)
            .build()
        billingClient.queryPurchasesAsync(params) { result, purchases ->
            if (result.responseCode != BillingClient.BillingResponseCode.OK) {
                onResult(emptyList())
                return@queryPurchasesAsync
            }
            val activeItems = purchases
                .filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
                .mapNotNull { p ->
                    val pid = p.products.firstOrNull() ?: return@mapNotNull null
                    pid to p.purchaseToken
                }
            onResult(activeItems)
        }
    }

    fun openManageSubscriptions(productId: String? = null) {
        val skuPart = if (!productId.isNullOrBlank()) "&sku=${Uri.encode(productId)}" else ""
        val url = "https://play.google.com/store/account/subscriptions?package=${Uri.encode(context.packageName)}$skuPart"
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = billingClient.isReady

    @JavascriptInterface
    fun getPackageName(): String = context.packageName
}
