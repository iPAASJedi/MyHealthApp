-- Legacy registration system: patient match procedure (synthetic example).
-- Called by the old front-desk app before creating a new patient record.
-- Ported as-is to src/matching/legacyMatcher.ts. Do not change behaviour without a spec.

CREATE OR REPLACE PROCEDURE sp_find_patient_match (
    p_family_name   IN  VARCHAR2,
    p_given_name    IN  VARCHAR2,
    p_birth_date    IN  DATE,
    p_postal_code   IN  VARCHAR2,
    o_patient_id    OUT VARCHAR2,
    o_match_rule    OUT VARCHAR2
) AS
BEGIN
    o_patient_id := NULL;
    o_match_rule := 'NONE';

    -- R1: exact family name (case-insensitive, trimmed) + exact birth date
    --     + same first letter of given name.
    SELECT patient_id INTO o_patient_id
      FROM patients
     WHERE UPPER(TRIM(family_name)) = UPPER(TRIM(p_family_name))
       AND birth_date = p_birth_date
       AND SUBSTR(UPPER(given_name), 1, 1) = SUBSTR(UPPER(p_given_name), 1, 1)
       AND ROWNUM = 1;
    o_match_rule := 'R1_NAME_DOB_INITIAL';
    RETURN;

EXCEPTION
    WHEN NO_DATA_FOUND THEN
        -- R2: if no R1 match, same birth date + same postal code + same given name.
        BEGIN
            SELECT patient_id INTO o_patient_id
              FROM patients
             WHERE birth_date = p_birth_date
               AND postal_code = p_postal_code
               AND UPPER(TRIM(given_name)) = UPPER(TRIM(p_given_name))
               AND ROWNUM = 1;
            o_match_rule := 'R2_DOB_POSTAL_GIVEN';
        EXCEPTION
            WHEN NO_DATA_FOUND THEN
                o_patient_id := NULL;
                o_match_rule := 'NONE';
        END;
END sp_find_patient_match;
/
-- Known behaviour (documented by the HIM team, never fixed):
--   * Former family names are ignored, so a patient who changed their name gets a duplicate record.
--   * ROWNUM = 1 returns an arbitrary row when several patients qualify.
--   * No sex or phone check, so same-initial twins born the same day can be matched to each other.
