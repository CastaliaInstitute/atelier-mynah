#include <stdint.h>
#include <pocketsphinx.h>

static ps_decoder_t *decoder;
static int16_t samples[2048];

int16_t *keyword_buffer(void) {
    return samples;
}

int keyword_open(void) {
    ps_config_t *config = ps_config_init(NULL);
    if (!config)
        return -1;
    ps_config_set_str(config, "hmm", "/acoustic");
    ps_config_set_str(config, "dict", "/mynah.dict");
    ps_config_set_str(config, "kws", "/mynah.kws");
    ps_config_set_int(config, "kws_delay", 12);
    ps_config_set_str(config, "loglevel", "ERROR");
    decoder = ps_init(config);
    ps_config_free(config);
    return decoder ? ps_start_utt(decoder) : -1;
}

int keyword_reset(void) {
    if (ps_end_utt(decoder) < 0)
        return -1;
    return ps_start_utt(decoder);
}

int keyword_process(int count) {
    if (count < 1 || count > (int)(sizeof(samples) / sizeof(*samples)))
        return -1;
    if (ps_process_raw(decoder, samples, count, 0, 0) < 0)
        return -1;
    return ps_get_hyp(decoder, NULL) != NULL;
}
