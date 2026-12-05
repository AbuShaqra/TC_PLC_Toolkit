// Sidecar unit tests for the ST_Recipe structure. Never added to the .plcproj; XAE never compiles them.
SETUP
	VAR
		recipe : ST_Recipe;
	END_VAR
END_SETUP

TEST 'a step keeps what was written to it'
	recipe.aSteps[3] := 7;
	ASSERT_EQ(recipe.aSteps[3], 7);
END_TEST

TEST 'the steps start at zero'
	ASSERT_EQ(recipe.aSteps[1], 0);
	ASSERT_EQ(recipe.aSteps[8], 0);
END_TEST

TEST 'the speed keeps its value'
	recipe.fSpeed := 12.5;
	ASSERT_NEAR(recipe.fSpeed, 12.5, 0.001);
END_TEST
