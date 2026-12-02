import {
  Operation,
  WorkerEvent,

  createRequest,
  validateResponse
} from "../../browser/protocol.js";


const output = document.getElementById("output");
const button = document.getElementById("run");

const encoder = new TextEncoder();


function log(message) {
  output.textContent += `${message}\n`;
}


function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}


function runTests() {
  output.textContent = "";
  button.disabled = true;

  const started = performance.now();

  let worker;
  let timeout;
  let finished = false;

  function finish(error = null) {
    if (finished) {
      return;
    }

    finished = true;

    clearTimeout(timeout);

    if (error) {
      log(`[FAIL] ${error.message}`);
    }

    worker?.terminate();

    log("[PASS] Worker terminated");

    button.disabled = false;
  }

  try {
    worker = new Worker(
      new URL(
        "../../browser/resource_encryption.worker.js",
        import.meta.url
      ),
      {
        type: "module"
      }
    );

    timeout = setTimeout(
      () => finish(
        new Error("Worker test timed out")
      ),
      30000
    );

    worker.addEventListener(
      "error",
      event => {
        event.preventDefault();

        finish(
          new Error("Worker runtime error")
        );
      }
    );

    worker.addEventListener(
      "messageerror",
      () => finish(
        new Error("Worker message error")
      )
    );

    worker.addEventListener(
      "message",
      event => {
        try {
          const response = validateResponse(
            event.data
          );

          if (
            response.event === WorkerEvent.FATAL
          ) {
            throw new Error(
              response.error.message
            );
          }

          if (
            response.event === WorkerEvent.READY
          ) {
            log(
              `[PASS] Worker initialized: ${(
                performance.now() -
                started
              ).toFixed(2)
              } ms`
            );

            worker.postMessage(
              createRequest(
                1,
                Operation.STATUS
              )
            );

            return;
          }

          if (!response.ok) {
            throw new Error(
              response.error.message
            );
          }

          switch (response.id) {
            case 1: {
              assert(
                response.result === "empty",
                "Expected empty vault"
              );

              log("[PASS] Empty worker vault");

              const passphrase =
                encoder.encode(
                  "worker-smoke-passphrase"
                );

              try {
                worker.postMessage(
                  createRequest(
                    2,
                    Operation.CREATE,
                    [passphrase]
                  ),
                  [passphrase.buffer]
                );

                assert(
                  passphrase.byteLength === 0,
                  "Passphrase buffer not detached"
                );

                log(
                  "[PASS] Passphrase transferred"
                );

              } finally {
                if (passphrase.byteLength > 0) {
                  passphrase.fill(0);
                }
              }

              break;
            }

            case 2:
              assert(
                typeof response.result ===
                "string",
                "Missing master key envelope"
              );

              log("[PASS] Worker vault created");

              worker.postMessage(
                createRequest(
                  3,
                  Operation.STATUS
                )
              );

              break;

            case 3:
              assert(
                response.result === "unlocked",
                "Expected unlocked vault"
              );

              log("[PASS] Worker vault unlocked");

              worker.postMessage(
                createRequest(
                  4,
                  Operation.LOCK
                )
              );

              break;

            case 4:
              worker.postMessage(
                createRequest(
                  5,
                  Operation.STATUS
                )
              );

              break;

            case 5:
              assert(
                response.result === "locked",
                "Expected locked vault"
              );

              log("[PASS] Worker vault locked");

              log("");
              log("ALL WORKER SMOKE TESTS PASSED");

              finish();

              break;

            default:
              throw new Error(
                "Unexpected response identifier"
              );
          }

        } catch (error) {
          finish(error);
        }
      }
    );

  } catch (error) {
    finish(error);
  }
}


button.addEventListener("click", runTests);
